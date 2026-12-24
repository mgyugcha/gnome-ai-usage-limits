// Runs a CLI without ever blocking the shell. Each one runs under `timeout`, which gives it its own
// process group and, on the deadline or on a TERM from us, signals that group and kills it a moment
// later. That needs no main loop source here, so it still happens after disable(). `timeout` only
// waits for the CLI itself, so once a CLI we stopped is gone, whatever is left of its group is
// killed too.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const TERM = 15;
// How `timeout` exits when the deadline passed and the CLI then left.
const TIMED_OUT = 124;
// Small, so that even output made of nothing but newlines never holds the shell for long.
const CHUNK_BYTES = 8 * 1024;
export const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
// A CLI that exits can leave a child holding its pipes: reading does not wait for that child.
const DRAIN_MS = 500;
// Reading is of low priority, so a busy shell may not get to it for a while. The drain timer ranks
// below the reads: it fires only once there is nothing left to read, never ahead of output that waits.
const AFTER_READS = GLib.PRIORITY_LOW + 1;

const pendingSources = new Set();
export const pendingSourceCount = () => pendingSources.size;

export function later(ms, fn, priority = GLib.PRIORITY_DEFAULT) {
    const id = GLib.timeout_add(priority, ms, () => {
        pendingSources.delete(id);
        fn();
        return GLib.SOURCE_REMOVE;
    });
    pendingSources.add(id);
    return id;
}

export function cancelLater(id) {
    if (pendingSources.delete(id)) GLib.source_remove(id);
}

export function joinBytes(chunks) {
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.length;
    }
    return all;
}

// Calls onLine for each complete line, and once more for a last line without a newline. Lines are
// cut at the newline byte and decoded whole: GJS's TextDecoder cannot decode a stream in pieces.
function lineSplitter(onLine) {
    const decoder = new TextDecoder();
    let pending = [];
    const emit = () => {
        onLine(decoder.decode(joinBytes(pending)));
        pending = [];
    };
    return {
        push(bytes) {
            let start = 0;
            for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, start)) {
                pending.push(bytes.subarray(start, at));
                emit();
                start = at + 1;
            }
            if (start < bytes.length) pending.push(bytes.slice(start));
        },
        end() {
            if (pending.length) emit();
        },
    };
}

function readAll(stream, cancellable, onChunk) {
    return new Promise(resolve => {
        const next = () => {
            // Low priority: a flood of output must not get ahead of drawing the screen.
            stream.read_bytes_async(CHUNK_BYTES, GLib.PRIORITY_LOW, cancellable, (source, result) => {
                let bytes;
                try {
                    bytes = source.read_bytes_finish(result);
                } catch {
                    resolve();
                    return;
                }
                if (bytes.get_size() === 0) {
                    resolve();
                    return;
                }
                try {
                    onChunk(bytes.toArray());
                } catch (error) {
                    // A bug here must not leave the read hanging.
                    console.error(error);
                    resolve();
                    return;
                }
                next();
            });
        };
        next();
    });
}

// The group's id is timeout's pid. That pid is not given to another process while the group has
// members, and an empty group makes `kill` fail harmlessly.
function killGroup(group) {
    try {
        Gio.Subprocess.new(['kill', '-KILL', '--', `-${group}`], Gio.SubprocessFlags.STDERR_SILENCE);
    } catch (error) {
        console.error(error);
    }
}

function writeStdin(pipe, text, close) {
    pipe.write_all_async(new TextEncoder().encode(text), GLib.PRIORITY_DEFAULT, null, (source, result) => {
        try {
            source.write_all_finish(result);
            if (close) source.close_async(GLib.PRIORITY_DEFAULT, null, null);
        } catch {
            // The CLI ended before reading its input: its exit status tells the rest.
        }
    });
}

// Resolves to {status, stdout, stderr, answer}. `status` is null when the CLI did not exit by itself: it
// could not start, was cancelled, was killed or printed too much.
// With `answers(line)`, the input stays open until a line passes that test, which is `answer`; the
// CLI then gets `graceMs` to leave on its own before it is stopped.
export function runCli(argv, options) {
    const {deadlineS, killAfterS = 2, stdin = null, answers = null, graceMs = 0} = options;
    const {cwd = null, cancellable = null, withStderr = false} = options;
    const failed = {status: null, stdout: '', stderr: '', answer: null};
    // A duration of 0 would mean no deadline at all.
    if (cancellable?.is_cancelled() || !(deadlineS > 0)) return Promise.resolve(failed);

    let proc;
    try {
        const launcher = new Gio.SubprocessLauncher({
            flags:
                Gio.SubprocessFlags.STDOUT_PIPE |
                (withStderr ? Gio.SubprocessFlags.STDERR_PIPE : Gio.SubprocessFlags.STDERR_SILENCE) |
                (stdin === null ? Gio.SubprocessFlags.NONE : Gio.SubprocessFlags.STDIN_PIPE),
        });
        if (cwd) launcher.set_cwd(cwd);
        proc = launcher.spawnv(['timeout', '-k', String(killAfterS), deadlineS.toFixed(3), ...argv]);
    } catch {
        return Promise.resolve(failed);
    }

    // Read now: it is gone once the process has been waited for.
    const group = proc.get_identifier();

    return new Promise(resolve => {
        const reading = new Gio.Cancellable();
        const out = {stdout: [], stderr: []};
        let bytes = 0;
        let stopped = false;
        let termSent = false;
        let graceId = 0;
        let drainId = 0;
        let cancelId = 0;
        let answer = null;

        const terminate = () => {
            termSent = true;
            proc.send_signal(TERM);
        };
        const stop = () => {
            stopped = true;
            terminate();
        };
        const splitter =
            answers &&
            lineSplitter(line => {
                if (stopped || answer !== null || !answers(line)) return;
                answer = line;
                if (stdin !== null) proc.get_stdin_pipe().close_async(GLib.PRIORITY_DEFAULT, null, null);
                graceId = later(graceMs, terminate);
            });
        const reader = (name, stream) => {
            const lines = name === 'stdout' ? splitter : null;
            return readAll(stream, reading, chunk => {
                bytes += chunk.length;
                if (bytes <= MAX_OUTPUT_BYTES) {
                    out[name].push(chunk);
                    lines?.push(chunk);
                } else if (!stopped) {
                    stop();
                }
            }).then(() => {
                lines?.end();
                stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
            });
        };

        const reads = [reader('stdout', proc.get_stdout_pipe())];
        if (withStderr) reads.push(reader('stderr', proc.get_stderr_pipe()));
        if (stdin !== null) writeStdin(proc.get_stdin_pipe(), stdin, !answers);

        let gone = false;
        const exited = new Promise(done => {
            proc.wait_async(null, () => {
                gone = true;
                if (termSent || (proc.get_if_exited() && proc.get_exit_status() === TIMED_OUT)) killGroup(group);
                if (!reading.is_cancelled()) drainId = later(DRAIN_MS, () => reading.cancel(), AFTER_READS);
                done();
            });
        });
        if (cancellable) {
            cancelId = cancellable.connect(() => {
                stop();
                // The CLI had already left: nothing else will come for what it left behind.
                if (gone) killGroup(group);
                cancelLater(graceId);
                cancelLater(drainId);
                reading.cancel();
            });
        }

        Promise.all([exited, ...reads]).then(() => {
            cancelLater(graceId);
            cancelLater(drainId);
            // Not from inside the "cancelled" handler, where disconnecting would deadlock.
            if (cancelId && !cancellable.is_cancelled()) cancellable.disconnect(cancelId);
            // What a stopped CLI printed is not used: decoding megabytes of it would only hold the shell.
            const text = chunks => (stopped ? '' : new TextDecoder().decode(joinBytes(chunks)));
            resolve({
                status: !stopped && proc.get_if_exited() ? proc.get_exit_status() : null,
                stdout: text(out.stdout),
                stderr: text(out.stderr),
                answer,
            });
        });
    });
}

// For our own GJS script, which starts no children: force_exit() is all it takes to end it.
export function outputOf(proc, deadlineS, cancellable = null) {
    return new Promise(resolve => {
        const end = () => proc.force_exit();
        const timerId = later(deadlineS * 1000, end);
        const cancelId = cancellable?.connect(() => {
            cancelLater(timerId);
            end();
        });
        proc.communicate_utf8_async(null, null, (source, result) => {
            cancelLater(timerId);
            if (cancelId && !cancellable.is_cancelled()) cancellable.disconnect(cancelId);
            let stdout = '';
            try {
                [, stdout] = source.communicate_utf8_finish(result);
            } catch {
                // No output: the status below says there is no reading.
            }
            resolve({status: source.get_if_exited() ? source.get_exit_status() : null, stdout: stdout ?? ''});
        });
    });
}

// PATH first, then ~/.local/bin, where these CLIs install themselves and which the shell's PATH
// does not always include.
export function findProgram(name, home) {
    const found = GLib.find_program_in_path(name);
    if (found) return found;
    const local = `${home}/.local/bin/${name}`;
    return GLib.file_test(local, GLib.FileTest.IS_EXECUTABLE) ? local : null;
}
