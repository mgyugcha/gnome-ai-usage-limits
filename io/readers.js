// One reader per provider. Each resolves to {code, stdout}: what the provider's parse() reads,
// with 127 for "not installed", 1 for "no reading" and -1 when the CLI did not finish.
// Claude, Codex, Antigravity and the OpenCode stats readers are adapted from herdr-usage-limits
// (MIT, Anton Nozikov), helpers/{claude-usage,codex-limits,agy-limits,opencode-spend}.sh @ cfa2583.
// Differs from upstream: JavaScript instead of shell, a single account, no Codex session-log
// snapshot and no Antigravity plan lookup.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {findProgram, outputOf, runCli} from './process.js';
import {databaseSpend, dbPath, exists} from './opencode-db.js';
import {GO_USAGE_URL, readOpencodeGo} from './opencode-go.js';

export const NO_RESULT = -1;
const NOT_INSTALLED = {code: 127, stdout: ''};
const NO_REPLY = {code: 1, stdout: ''};
const reading = stdout => ({code: 0, stdout});

export function createContext(extensionDir) {
    const home = GLib.getenv('HOME') || GLib.get_home_dir();
    return {
        getenv: GLib.getenv,
        extensionDir,
        home,
        dataHome: GLib.getenv('XDG_DATA_HOME') || `${home}/.local/share`,
        findProgram: name => findProgram(name, home),
        goUrl: GO_USAGE_URL,
        deadlineS: {claude: 15, codex: 15, agy: 25, go: 20, opencode: 10, sqlite: 20, pi: 60},
    };
}

const lines = text => text.split('\n');
// Anything else is not tried: a flood of lines would pay for one exception each.
const messageOf = line => {
    if (!line.startsWith('{')) return null;
    try {
        return JSON.parse(line);
    } catch {
        return null;
    }
};

const CLAUDE_REQUEST = JSON.stringify({
    type: 'control_request',
    request_id: 'ai-usage-limits',
    request: {subtype: 'get_usage', skip_behaviors: true},
});
const CLAUDE_ARGS = [
    '-p',
    '--safe-mode',
    '--no-session-persistence',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
];

async function readClaude(ctx, cancellable) {
    const claude = ctx.findProgram('claude');
    if (!claude) return NOT_INSTALLED;
    const isReply = line => messageOf(line)?.type === 'control_response';
    const {answer} = await runCli([claude, ...CLAUDE_ARGS], {
        deadlineS: ctx.deadlineS.claude,
        stdin: `${CLAUDE_REQUEST}\n`,
        answers: isReply,
        cancellable,
    });
    return answer ? reading(answer) : NO_REPLY;
}

const CODEX_REQUESTS = [
    {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {clientInfo: {name: 'ai-usage-limits', version: '1.0'}},
    },
    {jsonrpc: '2.0', method: 'initialized'},
    {jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read', params: {}},
];

async function readCodex(ctx, cancellable) {
    const codex = ctx.findProgram('codex');
    if (!codex) return NOT_INSTALLED;
    const isReply = line => messageOf(line)?.id === 2;
    const {answer} = await runCli([codex, 'app-server'], {
        deadlineS: ctx.deadlineS.codex,
        // The app-server stops when its input closes, so it stays open until the answer.
        stdin: CODEX_REQUESTS.map(r => `${JSON.stringify(r)}\n`).join(''),
        answers: isReply,
        graceMs: 2000,
        cancellable,
    });
    return answer ? reading(answer) : NO_REPLY;
}

const AGY_USAGE_SINCE = [1, 1, 11];
const problem = name => reading(JSON.stringify({problem: name}));

function isOlder(version) {
    const at = version.findIndex((n, i) => n !== AGY_USAGE_SINCE[i]);
    return at >= 0 && version[at] < AGY_USAGE_SINCE[at];
}

// Not cancellable: a cancel could report failure for a directory that was already made.
function makeTempDir() {
    return new Promise((resolve, reject) => {
        const template = 'ai-usage-limits-XXXXXX';
        Gio.File.new_tmp_dir_async(template, GLib.PRIORITY_DEFAULT, null, (_source, result) => {
            try {
                resolve(Gio.File.new_tmp_dir_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

// Resolves to what `finish` returns, or to `fallback` when it fails.
const settled = (start, fallback) =>
    new Promise(resolve => {
        start(finish => {
            try {
                resolve(finish());
            } catch {
                resolve(fallback);
            }
        });
    });

// Removes the working directory and whatever the CLI left in it, without following symlinks. A
// leftover in the temporary directory is cleared by the system, so failures are ignored.
async function removeTree(file) {
    const flags = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS;
    const list = await settled(done => {
        file.enumerate_children_async('standard::name,standard::type', flags, 0, null, (source, result) =>
            done(() => source.enumerate_children_finish(result)),
        );
    }, null);
    const nextFiles = () =>
        settled(done => {
            list.next_files_async(100, 0, null, (source, result) => done(() => source.next_files_finish(result)));
        }, []);
    for (let batch = list ? await nextFiles() : []; batch.length > 0; batch = await nextFiles()) {
        for (const info of batch) {
            const child = file.get_child(info.get_name());
            if (info.get_file_type() === Gio.FileType.DIRECTORY) await removeTree(child);
            else await remove(child);
        }
    }
    await remove(file);
}

const remove = file =>
    settled(done => {
        file.delete_async(GLib.PRIORITY_DEFAULT, null, (source, result) => done(() => source.delete_finish(result)));
    }, false);

// Only the usage is asked: no conversation is listed or opened. agy writes a log file per run;
// it is sent to /dev/null so they do not pile up every 15 minutes.
async function askAgy(ctx, agy, cwd, cancellable) {
    const end = GLib.get_monotonic_time() + ctx.deadlineS.agy * 1e6;
    const ask = args =>
        runCli([agy, ...args], {
            deadlineS: (end - GLib.get_monotonic_time()) / 1e6,
            cwd,
            withStderr: true,
            cancellable,
        });

    const versionReply = await ask(['--version']);
    if (versionReply.status !== 0) return problem('unreachable');
    const version = /^\D*(\d+)\.(\d+)\.(\d+)/m.exec(versionReply.stdout);
    if (!version || isOlder(version.slice(1).map(Number))) return problem('old-version');

    const models = await ask(['--log-file', '/dev/null', 'models']);
    if (models.status !== 0)
        return problem(/sign in/i.test(`${models.stdout}\n${models.stderr}`) ? 'signed-out' : 'unreachable');

    const usage = await ask(['-p', '/usage', '--output-format', 'json', '--log-file', '/dev/null']);
    const line = lines(usage.stdout).find(l => l.startsWith('{'));
    return line ? reading(line) : NO_REPLY;
}

async function readAgy(ctx, cancellable) {
    const agy = ctx.findProgram('agy');
    if (!agy) return NOT_INSTALLED;
    const dir = await makeTempDir();
    try {
        return await askAgy(ctx, agy, dir.get_path(), cancellable);
    } finally {
        await removeTree(dir);
    }
}

// The JSON object that `opencode stats` prints, which may follow other lines.
function statsObject({status, stdout}) {
    if (status !== 0) return null;
    const all = lines(stdout);
    const start = all.findIndex(l => l.startsWith('{'));
    const text = start < 0 ? '' : all.slice(start).join('').trim();
    return text.startsWith('{') && text.endsWith('}') ? text : null;
}

async function readOpencode(ctx, cancellable) {
    if (await exists(dbPath(ctx), cancellable)) {
        const totals = await databaseSpend(ctx, cancellable);
        return totals ? reading(totals) : NO_REPLY;
    }
    const opencode = ctx.findProgram('opencode');
    if (!opencode) return NOT_INSTALLED;
    const stats = days =>
        runCli([opencode, 'stats', '--days', days, '--json'], {
            deadlineS: ctx.deadlineS.opencode,
            killAfterS: 1,
            cancellable,
        });
    const [today, week] = (await Promise.all([stats('0'), stats('7')])).map(statsObject);
    return today && week ? reading(`{"today":${today},"week":${week}}`) : NO_REPLY;
}

// Pi's session files are read by a separate GJS process (see pi-scan.js).
async function readPi(ctx, cancellable) {
    if (cancellable?.is_cancelled()) return NO_REPLY;
    const now = Math.floor(Date.now() / 1000);
    const proc = Gio.Subprocess.new(
        ['gjs', '-m', `${ctx.extensionDir}/io/pi-scan.js`, `${ctx.home}/.pi`, `${now}`],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    );
    const {status, stdout} = await outputOf(proc, ctx.deadlineS.pi, cancellable);
    return {code: status ?? NO_RESULT, stdout};
}

const READERS = {
    claude: readClaude,
    codex: readCodex,
    agy: readAgy,
    opencode: readOpencode,
    'opencode-go': readOpencodeGo,
    pi: readPi,
};

export async function readProvider(ctx, provider, cancellable = null) {
    const cancelled = {code: NO_RESULT, stdout: ''};
    try {
        const result = await READERS[provider.id](ctx, cancellable);
        return cancellable?.is_cancelled() ? cancelled : result;
    } catch (error) {
        // A cancelled Gio call fails: on every screen lock that is not an error to log.
        if (cancellable?.is_cancelled()) return cancelled;
        throw error;
    }
}
