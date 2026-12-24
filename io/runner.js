import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// The helpers enforce their own deadlines (15-25 s). This is a backstop so a
// stuck helper can never hold resources for longer than this.
const RUN_DEADLINE_S = 60;
// After the stop request (TERM), the session gets this long before it is killed.
export const KILL_AFTER_S = 2;
export const NO_RESULT = -1;
const TERM = {number: 15};

// Each helper runs in its own session whose id is the helper's pid, so signalling
// "-pid" reaches the CLI it started too, even after the helper itself has exited.
const SESSION_WRAPPER = GLib.find_program_in_path('setsid');

// TERM goes out now. KILL follows from a detached shell that is not a GLib source, so
// it still happens after disable(). The KILL step only hits the target if it still exists.
const END_SESSION =
    'kill -TERM -- "$1" 2>/dev/null; (sleep "$2"; kill -KILL -- "$1" 2>/dev/null) </dev/null >/dev/null 2>&1 &';

// Every GLib source this module creates; disable() must leave none behind.
const pendingSources = new Set();
export const pendingSourceCount = () => pendingSources.size;

function later(seconds, fn) {
    const id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
        pendingSources.delete(id);
        fn();
        return GLib.SOURCE_REMOVE;
    });
    pendingSources.add(id);
    return id;
}

function cancelLater(id) {
    if (id && pendingSources.delete(id)) GLib.source_remove(id);
}

function argvFor(extensionDir, provider) {
    const base = ['sh', `${extensionDir}/${provider.helper}`];
    return SESSION_WRAPPER ? [SESSION_WRAPPER, ...base] : base;
}

// Only called while the helper is unreaped (not finished), so its pid, and with it the
// group id, cannot have been reused by another process. The killer is started without
// blocking; its exit is reaped by a callback that finishes at once (the shell backgrounds
// the KILL step and returns). If the killer cannot start, the helper alone gets TERM.
function endHelper(proc) {
    const pid = proc.get_identifier();
    if (!pid) return;
    const target = SESSION_WRAPPER ? `-${pid}` : `${pid}`;
    try {
        const killer = Gio.Subprocess.new(
            ['sh', '-c', END_SESSION, 'sh', target, String(KILL_AFTER_S)],
            Gio.SubprocessFlags.NONE,
        );
        killer.wait_async(null, () => {});
    } catch {
        try {
            proc.send_signal(TERM.number);
        } catch {
            // Best effort: the helper still ends by its own deadline.
        }
    }
}

// Resolves to {code, stdout}. Never rejects: failures become NO_RESULT.
// stderr is silenced on purpose; helper output is never logged.
export function runHelper(extensionDir, provider, cancellable = null) {
    return new Promise(resolve => {
        let proc;
        try {
            proc = Gio.Subprocess.new(
                argvFor(extensionDir, provider),
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
            );
        } catch {
            resolve({code: NO_RESULT, stdout: ''});
            return;
        }

        let finished = false;
        let stopping = false;
        let deadline = 0;
        let cancelId = 0;

        const finish = result => {
            if (finished) return;
            finished = true;
            cancelLater(deadline);
            if (cancellable && cancelId) cancellable.disconnect(cancelId);
            resolve(result);
        };

        const stop = () => {
            if (finished || stopping) return;
            stopping = true;
            cancelLater(deadline);
            deadline = 0;
            endHelper(proc);
        };

        // The deadline is scheduled before a cancel is checked, so a stop that is
        // already requested never leaves a timer behind.
        deadline = later(RUN_DEADLINE_S, stop);
        if (cancellable?.is_cancelled()) stop();
        else if (cancellable) cancelId = cancellable.connect(stop);

        proc.communicate_utf8_async(null, null, (source, res) => {
            let stdout;
            try {
                [, stdout] = source.communicate_utf8_finish(res);
            } catch {
                finish({code: NO_RESULT, stdout: ''});
                return;
            }
            const exited = source.get_if_exited();
            finish({code: exited ? source.get_exit_status() : NO_RESULT, stdout: stdout ?? ''});
        });
    });
}
