// Behavior of the readers, with fake CLIs, made-up databases and keys, and an HTTP server on
// localhost. No real CLI, account, key or service is touched.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {test, assertEqual, assertTrue, tempDir} from './support.js';
import {createContext, readProvider, NO_RESULT} from '../io/readers.js';
import {runCli, outputOf, pendingSourceCount, findProgram, MAX_OUTPUT_BYTES} from '../io/process.js';
import {GO_USAGE_URL} from '../io/opencode-go.js';
import {PROVIDERS} from '../providers/index.js';

const REPO = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent()
    .get_path();
const ROOT = tempDir('io');
const NOW = Math.floor(Date.now() / 1000);
const provider = id => PROVIDERS.find(p => p.id === id);

let serial = 0;
function dir() {
    const path = `${ROOT}/${++serial}`;
    GLib.mkdir_with_parents(path, 0o700);
    return path;
}

function write(path, text) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
    GLib.file_set_contents(path, text);
}

function script(body) {
    const path = `${dir()}/cli`;
    write(path, `#!/bin/sh\n${body}\n`);
    Gio.File.new_for_path(path).set_attribute_uint32('unix::mode', 0o755, Gio.FileQueryInfoFlags.NONE, null);
    return path;
}

// A context whose home is empty and where only the given programs exist, plus the real sqlite3.
function context(programs = {}, over = {}) {
    const home = dir();
    const real = name => (name === 'sqlite3' ? GLib.find_program_in_path(name) : null);
    return {
        ...createContext(REPO),
        home,
        dataHome: `${home}/.local/share`,
        findProgram: name => (name in programs ? programs[name] : real(name)),
        goUrl: 'http://127.0.0.1:9/usage',
        getenv: () => null,
        ...over,
    };
}

const read = (ctx, id, cancellable) => readProvider(ctx, provider(id), cancellable);
const report = async (ctx, id) => provider(id).parse((await read(ctx, id)).stdout, NOW);

const sleep = ms =>
    new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => (resolve(), GLib.SOURCE_REMOVE)));

const contents = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);

// A process that exited may stay a zombie for a moment.
function isAlive(pid) {
    try {
        return !/\) Z /.test(contents(`/proc/${pid}/stat`));
    } catch {
        return false;
    }
}

async function waitFor(check, ms = 8000) {
    for (let waited = 0; waited < ms && !check(); waited += 50) await sleep(50);
    return check();
}

const pidIn = file => contents(file).trim();
const seconds = from => (GLib.get_monotonic_time() - from) / 1e6;

const claudeReply = percent =>
    JSON.stringify({
        type: 'control_response',
        response: {subtype: 'success', response: {rate_limits: {limits: [{kind: 'session', percent}]}}},
    });

test('not installed: every reader answers 127 with no CLI, no key, no database and no ~/.pi', async () => {
    const ctx = context();
    const codes = [];
    for (const p of PROVIDERS) codes.push((await read(ctx, p.id)).code);
    assertEqual(codes, [127, 127, 127, 127, 127, 127]);
});

test('binaries are found on PATH and then in ~/.local/bin', () => {
    const home = dir();
    assertEqual(findProgram('ai-usage-no-such-cli', home), null);
    const local = `${home}/.local/bin/ai-usage-no-such-cli`;
    write(local, '#!/bin/sh\n');
    assertEqual(findProgram('ai-usage-no-such-cli', home), null, 'not executable');
    Gio.File.new_for_path(local).set_attribute_uint32('unix::mode', 0o755, Gio.FileQueryInfoFlags.NONE, null);
    assertEqual(findProgram('ai-usage-no-such-cli', home), local);
    assertEqual(findProgram('sh', home), GLib.find_program_in_path('sh'));
});

test('claude: the request goes on stdin and the reply is read', async () => {
    const seen = dir();
    const claude = script(`read -r line; printf '%s' "$line" > "${seen}/request"; echo "$@" > "${seen}/args"
echo 'some other line'; echo '${claudeReply(31)}'`);
    const ctx = context({claude});
    assertEqual((await report(ctx, 'claude')).windows[0].percent, 31);
    assertEqual(JSON.parse(contents(`${seen}/request`)).request.subtype, 'get_usage');
    assertTrue(contents(`${seen}/args`).includes('--no-session-persistence'));
});

test('codex: stdin stays open until the answer with id 2, and the CLI may leave by itself', async () => {
    const seen = dir();
    const reply = JSON.stringify({
        id: 2,
        error: {code: 401, message: '{\n  "error": {\n    "message": "Your subscription is not active"\n  }\n}'},
    });
    const codex = script(`read -r a; read -r b; read -r c
printf '%s\\n' "$a" "$b" "$c" > "${seen}/requests"
printf '%s\\n' '{"id":20,"result":{}}'
printf '%s\\n' '${reply}'
cat > /dev/null; echo closed > "${seen}/closed"`);
    const started = GLib.get_monotonic_time();
    const result = await report(context({codex}), 'codex');
    assertEqual([result.status, result.message], ['error', 'Your subscription is not active']);
    assertTrue(seconds(started) < 1.5, 'it left when its input closed');
    assertTrue(GLib.file_test(`${seen}/closed`, GLib.FileTest.EXISTS));
    assertEqual(
        contents(`${seen}/requests`)
            .trim()
            .split('\n')
            .map(l => JSON.parse(l).method),
        ['initialize', 'initialized', 'account/rateLimits/read'],
    );
});

test('codex: a CLI that stays after answering is stopped', async () => {
    const pid = `${dir()}/pid`;
    const codex = script(`echo $$ > "${pid}"; echo '{"id":2,"result":{}}'; exec sleep 30`);
    const started = GLib.get_monotonic_time();
    const result = await read(context({codex}), 'codex');
    assertEqual(result.code, 0);
    assertTrue(seconds(started) < 6, `${seconds(started)} s`);
    assertTrue(await waitFor(() => !isAlive(pidIn(pid))), 'stopped');
});

function fakeAgy(body) {
    const seen = dir();
    const agy = script(`echo "$*" >> "${seen}/calls"; pwd > "${seen}/cwd"; ls -A >> "${seen}/listing"
case "$*" in
--version) echo 'agy 1.2.0';;
${body}
esac`);
    return {agy, seen};
}

test('agy: only version, models and /usage, in an empty directory that is removed', async () => {
    const usage = JSON.stringify({
        status: 'SUCCESS',
        command: {data: {groups: [{buckets: [{id: 'gemini-5h', remaining_fraction: 0.75}]}]}},
    });
    const {agy, seen} = fakeAgy(`*models) touch left-behind; mkdir -p deep/er;;\n-p*) echo '${usage}';;`);
    const ctx = context({agy});
    assertEqual((await report(ctx, 'agy')).windows[0].percent, 25);
    assertEqual(contents(`${seen}/calls`).trim().split('\n'), [
        '--version',
        '--log-file /dev/null models',
        '-p /usage --output-format json --log-file /dev/null',
    ]);
    assertTrue(contents(`${seen}/listing`).startsWith('left-behind') || contents(`${seen}/listing`).startsWith('deep'));
    const cwd = contents(`${seen}/cwd`).trim();
    assertTrue(cwd !== GLib.get_current_dir() && !GLib.file_test(cwd, GLib.FileTest.EXISTS), 'removed');
});

test('agy: old version, signed out and unreachable have their own messages', async () => {
    const messageOf = async body => (await report(context({agy: script(body)}), 'agy')).message;
    assertEqual(await messageOf('echo 1.1.10'), 'Needs agy 1.1.11 or newer');
    const failing = text => `case "$*" in --version) echo 1.1.11;; *) echo '${text}' >&2; exit 1;; esac`;
    assertEqual(await messageOf(failing('Please Sign In first')), 'Sign in to agy to see its limits');
    assertEqual(await messageOf(failing('no network')), "agy couldn't reach Antigravity");
    assertEqual(await messageOf('exit 1'), "agy couldn't reach Antigravity");
});

test('agy: the three calls share one deadline', async () => {
    const agy = script('case "$*" in --version) echo 1.2.0;; *) exec sleep 30;; esac');
    const ctx = context({agy}, {deadlineS: {...createContext(REPO).deadlineS, agy: 1}});
    const started = GLib.get_monotonic_time();
    assertEqual((await report(ctx, 'agy')).status, 'error');
    assertTrue(seconds(started) < 3, `${seconds(started)} s`);
});

const short = (programs, deadline = 1) => context(programs, {deadlineS: {claude: deadline, codex: deadline}});

test('deadline: a CLI that does not answer is stopped', async () => {
    const pid = `${dir()}/pid`;
    const started = GLib.get_monotonic_time();
    assertEqual((await read(short({claude: script(`echo $$ > "${pid}"; exec sleep 30`)}), 'claude')).code, 1);
    assertTrue(seconds(started) >= 1 && seconds(started) < 3, `${seconds(started)} s`);
    assertTrue(await waitFor(() => !isAlive(pidIn(pid))));
});

test('deadline: a CLI and its child that ignore TERM are killed', async () => {
    const out = dir();
    const claude = script(`trap '' TERM; echo $$ > "${out}/cli"; sleep 30 & echo $! > "${out}/child"; wait`);
    const started = GLib.get_monotonic_time();
    assertEqual((await read(short({claude}), 'claude')).code, 1);
    assertTrue(seconds(started) >= 3 && seconds(started) < 6, `killed after ${seconds(started)} s`);
    assertTrue(await waitFor(() => !isAlive(pidIn(`${out}/cli`)) && !isAlive(pidIn(`${out}/child`))));
});

// The CLI leaves on TERM, but its child does not.
function deafChild(onTerm = '') {
    const out = dir();
    const trap = onTerm ? `trap '${onTerm}' TERM` : '';
    const claude = script(`${trap}
echo $$ > "${out}/cli"
sh -c 'trap "" TERM; echo $$ > "$0"; exec sleep 30' "${out}/child" &
wait`);
    return {claude, out};
}

const bothGone = out => waitFor(() => !isAlive(pidIn(`${out}/cli`)) && !isAlive(pidIn(`${out}/child`)), 4000);

// The child has started and ignores TERM.
const started = out => waitFor(() => GLib.file_test(`${out}/child`, GLib.FileTest.EXISTS));

test('deadline: a child that ignores TERM is killed although its parent left on TERM', async () => {
    for (const onTerm of ['', 'exit 0']) {
        const {claude, out} = deafChild(onTerm);
        assertEqual((await read(short({claude}), 'claude')).code, 1);
        assertTrue(await bothGone(out), `trap "${onTerm}"`);
        assertEqual(pendingSourceCount(), 0);
    }
});

test('cancel: a child that ignores TERM is killed although its parent left on TERM', async () => {
    for (const onTerm of ['', 'exit 0']) {
        const {claude, out} = deafChild(onTerm);
        const cancellable = new Gio.Cancellable();
        const pending = read(context({claude}), 'claude', cancellable);
        assertTrue(await started(out));
        cancellable.cancel();
        assertEqual(pendingSourceCount(), 0);
        assertEqual((await pending).code, NO_RESULT);
        assertTrue(await bothGone(out), `trap "${onTerm}"`);
    }
});

test('cancel: also reaches the child of a CLI that had just ended by itself', async () => {
    const pid = `${dir()}/pid`;
    const claude = script(`sleep 20 & echo $! > "${pid}"`);
    const cancellable = new Gio.Cancellable();
    const pending = read(context({claude}), 'claude', cancellable);
    assertTrue(await waitFor(() => pendingSourceCount() === 1), 'waiting for the rest of the output');
    cancellable.cancel();
    assertEqual(pendingSourceCount(), 0);
    assertEqual((await pending).code, NO_RESULT);
    assertTrue(await waitFor(() => !isAlive(pidIn(pid)), 4000));
});

// The longest the main loop went without running a 5 ms timer while `fn` ran.
async function longestStall(fn) {
    let last = GLib.get_monotonic_time();
    let max = 0;
    const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5, () => {
        const now = GLib.get_monotonic_time();
        max = Math.max(max, now - last);
        last = now;
        return GLib.SOURCE_CONTINUE;
    });
    await fn();
    GLib.source_remove(id);
    return max / 1000;
}

test('output made only of newlines does not hold the main loop', async () => {
    const cli = script("exec yes ''");
    for (const answers of [null, () => false]) {
        const ms = await longestStall(() => runCli([cli], {deadlineS: 30, answers}));
        print(`     longest stall${answers ? ' splitting lines' : ''}: ${ms.toFixed(1)} ms`);
        assertTrue(ms < 40, `${ms} ms`);
    }
});

test('output is not lost when the main loop is too busy to read it at once', async () => {
    const claude = script(`read -r line; echo '${claudeReply(31)}'`);
    // Keeps everything of low priority, as the reads are, waiting longer than the drain time.
    const until = GLib.get_monotonic_time() + 1.5e6;
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () =>
        GLib.get_monotonic_time() < until ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE,
    );
    assertEqual((await report(context({claude}), 'claude')).windows[0].percent, 31);
    assertEqual((await runCli(['echo', 'kept'], {deadlineS: 10})).stdout, 'kept\n');
});

test('a child left holding the output does not hold the read', async () => {
    const pid = `${dir()}/pid`;
    const claude = script(`sleep 20 & echo $! > "${pid}"; echo '${claudeReply(7)}'`);
    const started = GLib.get_monotonic_time();
    assertEqual((await report(context({claude}), 'claude')).windows[0].percent, 7);
    assertTrue(seconds(started) < 3, `${seconds(started)} s`);
    // It is not ours to stop once the CLI has left on its own.
    GLib.spawn_command_line_sync(`kill ${pidIn(pid)}`);
    assertEqual(pendingSourceCount(), 0);
});

test('huge output is cut off and the CLI is stopped', async () => {
    const pid = `${dir()}/pid`;
    const claude = script(
        `echo $$ > "${pid}"; exec yes 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'`,
    );
    const {status, stdout} = await runCli([claude], {deadlineS: 30});
    assertEqual(status, null);
    assertTrue(stdout.length <= MAX_OUTPUT_BYTES);
    assertTrue(await waitFor(() => !isAlive(pidIn(pid))));
    assertEqual((await read(context({claude}), 'claude')).code, 1);
});

test('broken output is no reading', async () => {
    const claude = script(`printf '\\377\\376{"type":"control_res\\n{oops'`);
    const codex = script(`echo '"id":2 but not JSON'`);
    const ctx = context({claude, codex});
    assertEqual([(await read(ctx, 'claude')).code, (await read(ctx, 'codex')).code], [1, 1]);
});

test('lines arrive whole however the output is cut', async () => {
    const long = 'x'.repeat(200000);
    const out = `${dir()}/out`;
    write(out, `${long}\nñandú\nlast`);
    const {stdout} = await runCli(['cat', out], {deadlineS: 10});
    assertEqual(stdout.split('\n'), [long, 'ñandú', 'last']);
});

test('cancel (disable) ends the read, the CLI and its child, and leaves no source', async () => {
    const out = dir();
    const claude = script(`trap '' TERM; echo $$ > "${out}/cli"; sleep 30 & echo $! > "${out}/child"; wait`);
    const cancellable = new Gio.Cancellable();
    const pending = read(context({claude}), 'claude', cancellable);
    assertTrue(await waitFor(() => GLib.file_test(`${out}/child`, GLib.FileTest.EXISTS)));
    const started = GLib.get_monotonic_time();
    cancellable.cancel();
    assertEqual(pendingSourceCount(), 0, 'no source right after the cancel');
    assertEqual((await pending).code, NO_RESULT);
    assertTrue(seconds(started) < 4, `${seconds(started)} s`);
    assertTrue(await waitFor(() => !isAlive(pidIn(`${out}/cli`)) && !isAlive(pidIn(`${out}/child`))));
    assertEqual(pendingSourceCount(), 0);
});

test('cancel while the codex grace period runs removes its timer', async () => {
    const codex = script(`echo '{"id":2,"result":{}}'; exec sleep 30`);
    const cancellable = new Gio.Cancellable();
    const pending = read(context({codex}), 'codex', cancellable);
    assertTrue(await waitFor(() => pendingSourceCount() === 1));
    cancellable.cancel();
    assertEqual(pendingSourceCount(), 0);
    assertEqual((await pending).code, NO_RESULT);
});

test('an already cancelled read starts nothing', async () => {
    const mark = `${dir()}/ran`;
    const claude = script(`touch "${mark}"`);
    const cancellable = new Gio.Cancellable();
    cancellable.cancel();
    assertEqual((await read(context({claude}), 'claude', cancellable)).code, NO_RESULT);
    await sleep(200);
    assertEqual(GLib.file_test(mark, GLib.FileTest.EXISTS), false);
});

test('a cancel at any moment resolves every reader without an error or a source', async () => {
    const programs = Object.fromEntries(['claude', 'codex', 'agy', 'opencode'].map(n => [n, script('exec sleep 30')]));
    const workDirs = () => {
        const list = Gio.File.new_for_path(GLib.get_tmp_dir()).enumerate_children(
            'standard::name',
            Gio.FileQueryInfoFlags.NONE,
            null,
        );
        const names = [];
        for (let info = list.next_file(null); info; info = list.next_file(null)) names.push(info.get_name());
        return names.filter(n => n.startsWith('ai-usage-limits-')).sort();
    };
    const before = workDirs();
    for (const delay of [0, 1, 5, 100]) {
        const ctx = context(programs);
        database(ctx, LEGACY);
        GLib.mkdir_with_parents(`${ctx.home}/.pi/agent/sessions`, 0o700);
        const cancellable = new Gio.Cancellable();
        const pending = Promise.all(PROVIDERS.map(p => read(ctx, p.id, cancellable)));
        if (delay) await sleep(delay);
        cancellable.cancel();
        assertEqual(pendingSourceCount(), 0, `after ${delay} ms`);
        const codes = (await pending).map(r => r.code);
        // A reader that had already finished keeps its answer.
        assertTrue(
            codes.every(c => [NO_RESULT, 0, 1, 127].includes(c)),
            `${codes}`,
        );
        assertEqual(pendingSourceCount(), 0);
    }
    assertEqual(workDirs(), before, 'no agy working directory left');
});

// ---- OpenCode database ----

function database(ctx, sql) {
    const path = `${ctx.dataHome}/opencode/opencode.db`;
    write(`${path}.sql`, sql);
    const [, , err, status] = GLib.spawn_command_line_sync(`sqlite3 -bail "${path}" ".read ${path}.sql"`);
    assertEqual(status, 0, new TextDecoder().decode(err));
    return path;
}

const LEGACY = `create table session(id text, time_updated integer);
create table message(session_id text, time_created integer, data text);
insert into session values ('a', 1);
insert into message values ('a', ${NOW * 1000 - 1000}, '{"role":"assistant","tokens":{"input":100,"output":20,"cache":{"read":3}}}');
insert into message values ('a', ${NOW * 1000 - 1000}, '{"role":"user","tokens":{"input":999}}');`;

const CURRENT = `create table session_v2(id text, time_updated integer);
create table session_message(session_id text, time_created integer, data text, type text);
insert into session_v2 values ('b', 1);
insert into session_message values ('b', ${(NOW - 3 * 86400) * 1000}, '{"tokens":{"input":1000,"reasoning":1}}', 'assistant');`;

test('OpenCode tokens: added up from the legacy and the current tables', async () => {
    const ctx = context();
    database(ctx, `${LEGACY}\n${CURRENT}`);
    assertEqual((await report(ctx, 'opencode')).spend, {today: 123, week: 1124});
});

test('OpenCode tokens: with a database but no sqlite3 there is no reading', async () => {
    const ctx = context({sqlite3: null, opencode: script('exit 0')});
    database(ctx, LEGACY);
    assertEqual((await read(ctx, 'opencode')).code, 1);
});

test('OpenCode tokens: without a database, today and week come from "opencode stats"', async () => {
    const opencode = script(`echo 'a notice'; case "$3" in 0) echo '{"tokens":{"input":10,"output":5}}';;
*) printf '{"tokens":\\n{"input":40,"output":2}}\\n';; esac`);
    assertEqual((await report(context({opencode}), 'opencode')).spend, {today: 15, week: 42});
    assertEqual((await read(context({opencode: script('exit 3')}), 'opencode')).code, 1);
});

// ---- OpenCode Go ----

// Answers on localhost with `status` and `body`, and keeps what each request carried.
async function withServer(handler, fn) {
    const server = new Soup.Server({});
    const requests = [];
    server.add_handler(null, (_server, message, path) => {
        const headers = message.get_request_headers();
        requests.push({
            path,
            authorization: headers.get_one('Authorization'),
            org: headers.get_one('x-opencode-org-id'),
        });
        handler(message, path);
    });
    server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
    try {
        return await fn(`${server.get_uris()[0].to_string()}usage`, requests);
    } finally {
        server.disconnect();
    }
}

const answer =
    (status, body = '') =>
    message => {
        message.set_status(status, null);
        message.set_response('application/json', Soup.MemoryUse.COPY, new TextEncoder().encode(body));
    };

const KEY = 'fixture-go-key-not-real';
const authFile = (ctx, path, data) => write(`${ctx.home}/${path}`, JSON.stringify(data));
const withKey = (ctx, key = KEY) => {
    authFile(ctx, '.local/share/opencode/auth.json', {'opencode-go': {type: 'api', key}});
    return ctx;
};

const METERS = JSON.stringify({
    usage: Object.fromEntries(['rolling', 'weekly', 'monthly'].map(k => [k, {percent: 12, resetsAt: NOW + 100}])),
});

test('OpenCode Go: the real address is opencode.ai over HTTPS', () => {
    assertEqual(GO_USAGE_URL, 'https://opencode.ai/zen/go/v1/usage');
    assertEqual(createContext(REPO).goUrl, GO_USAGE_URL);
});

test('OpenCode Go: the key is sent as a bearer token and the usage is read', async () => {
    await withServer(answer(200, METERS), async (goUrl, requests) => {
        const result = await report(withKey(context({}, {goUrl})), 'opencode-go');
        assertEqual(
            result.windows.map(w => w.percent),
            [12, 12, 12],
        );
        assertEqual(requests, [{path: '/usage', authorization: `Bearer ${KEY}`, org: null}]);
    });
});

test('OpenCode Go: 401, 403 and other codes, none of them showing the key', async () => {
    for (const [status, code, message] of [
        [401, 0, 'OpenCode Go rejected the key'],
        [403, 127, null],
        [500, 0, 'OpenCode Go answered HTTP 500'],
    ]) {
        await withServer(answer(status, 'secret body'), async goUrl => {
            const result = await read(withKey(context({}, {goUrl})), 'opencode-go');
            assertEqual(result.code, code, `${status}`);
            assertTrue(!result.stdout.includes(KEY));
            if (message) assertEqual(provider('opencode-go').parse(result.stdout, NOW).message, message);
        });
    }
});

test('OpenCode Go: a redirect is not followed, so the key goes nowhere else', async () => {
    const redirect = (message, path) => {
        if (path !== '/usage') return answer(200, METERS)(message);
        message.set_status(302, null);
        message.get_response_headers().append('Location', '/elsewhere');
    };
    await withServer(redirect, async (goUrl, requests) => {
        const result = await report(withKey(context({}, {goUrl})), 'opencode-go');
        assertEqual(result.message, 'OpenCode Go answered HTTP 302');
        assertEqual(requests.length, 1);
    });
});

test('OpenCode Go: no reply within the deadline, unreachable, huge and cancelled replies', async () => {
    const never = message => message.pause();
    await withServer(never, async goUrl => {
        const ctx = withKey(context({}, {goUrl, deadlineS: {go: 1, sqlite: 5}}));
        const started = GLib.get_monotonic_time();
        assertEqual(await read(ctx, 'opencode-go'), {code: 1, stdout: ''});
        assertTrue(seconds(started) < 3);
        const cancellable = new Gio.Cancellable();
        const pending = read(withKey(context({}, {goUrl})), 'opencode-go', cancellable);
        await sleep(200);
        cancellable.cancel();
        assertEqual(pendingSourceCount(), 0, 'no source right after the cancel');
        assertEqual((await pending).code, NO_RESULT);
    });
    assertEqual(await read(withKey(context()), 'opencode-go'), {code: 1, stdout: ''});
    await withServer(answer(200, 'x'.repeat(2 * 1024 * 1024)), async goUrl => {
        assertEqual((await read(withKey(context({}, {goUrl})), 'opencode-go')).code, 1);
    });
});

// A reply that never ends: `write` sends the body piece by piece until the client closes.
async function withEndlessReply(piece, everyMs, fn) {
    const service = new Gio.SocketService();
    const port = service.add_any_inet_port(null);
    const closed = [];
    const encode = text => new TextEncoder().encode(text);
    service.connect('incoming', (_service, connection) => {
        const index = closed.push(false) - 1;
        const end = () => (closed[index] = true);
        const input = connection.get_input_stream();
        const watch = () =>
            input.read_bytes_async(4096, GLib.PRIORITY_DEFAULT, null, (source, result) => {
                try {
                    if (source.read_bytes_finish(result).get_size() > 0) return watch();
                } catch {
                    // Reset by the client.
                }
                end();
            });
        watch();
        const output = connection.get_output_stream();
        const send = bytes =>
            output.write_all_async(bytes, GLib.PRIORITY_DEFAULT, null, (source, result) => {
                try {
                    source.write_all_finish(result);
                } catch {
                    return end();
                }
                if (closed[index]) return;
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, everyMs, () => {
                    send(encode(`${piece.length.toString(16)}\r\n${piece}\r\n`));
                    return GLib.SOURCE_REMOVE;
                });
            });
        send(encode('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'));
        return true;
    });
    service.start();
    try {
        await fn(`http://127.0.0.1:${port}/usage`, closed);
    } finally {
        service.stop();
        service.close();
    }
}

test('OpenCode Go: an endless or dripping reply is closed when it is given up', async () => {
    const deadlineS = {go: 1, sqlite: 5};
    for (const [piece, everyMs] of [
        ['x'.repeat(64 * 1024), 1],
        ['x', 100],
    ]) {
        await withEndlessReply(piece, everyMs, async (goUrl, closed) => {
            const ctx = withKey(context({}, {goUrl, deadlineS}));
            assertEqual((await read(ctx, 'opencode-go')).code, 1);
            assertTrue(await waitFor(() => closed.length === 1 && closed[0], 1000), `${piece.length}: ${closed}`);
        });
    }
    await withEndlessReply('x', 100, async (goUrl, closed) => {
        const cancellable = new Gio.Cancellable();
        const pending = read(withKey(context({}, {goUrl})), 'opencode-go', cancellable);
        await sleep(300);
        cancellable.cancel();
        assertEqual((await pending).code, NO_RESULT);
        assertTrue(await waitFor(() => closed[0], 1000), 'closed on cancel');
    });
});

const CREDENTIAL = (integration, key) => `create table if not exists credential(
  id text, integration_id text, value text, active integer, time_created integer);
insert into credential values ('${key}', '${integration}', '{"type":"key","key":"${key}"}', 1, 1);`;

// What reaches the server: {key, org}; null when the provider counts as not installed; the read's
// reply when nothing is sent.
async function sent(prepare, env = {}) {
    return withServer(answer(200, METERS), async (goUrl, requests) => {
        const ctx = context({}, {goUrl});
        const vars = prepare(ctx) ?? env;
        ctx.getenv = name => vars[name.replace('AI_USAGE_LIMITS_OPENCODE_GO_', '')] ?? env[name] ?? null;
        const result = await read(ctx, 'opencode-go');
        if (result.code === 127) return null;
        if (requests.length === 0) return result.stdout;
        return {key: requests[0].authorization.replace('Bearer ', ''), org: requests[0].org};
    });
}

const signIn = (value, {id = 'opencode', active = 1, at = 1} = {}) => `create table if not exists credential(
  id text, integration_id text, value text, active integer, time_created integer);
insert into credential values ('${++serial}', '${id}', '${JSON.stringify(value)}', ${active}, ${at});`;
const oauth = (over = {}) => ({type: 'oauth', access: 'session-token', expires: (NOW + 3600) * 1000, ...over});
const sentFromDb = value => sent(ctx => void database(ctx, signIn(value)));
const only = key => ({key, org: null});

const PLACES = ['.local/share/opencode/auth.json', '.config/opencode/auth.json', '.pi/agent/auth.json'];

test('OpenCode Go: each auth.json is read, for its Go key and its general key', async () => {
    for (const path of PLACES) {
        for (const name of ['opencode-go', 'opencode']) {
            const got = await sent(ctx => void authFile(ctx, path, {[name]: {type: 'api', key: `${name}-key`}}));
            assertEqual(got, only(`${name}-key`), `${path} ${name}`);
        }
    }
});

test('OpenCode Go: the order is Go key in the database, then each file, Go before general', async () => {
    const both = {opencode: {key: 'general'}, 'opencode-go': {key: 'go'}};
    assertEqual(await sent(ctx => void authFile(ctx, PLACES[0], both)), only('go'));
    assertEqual(
        await sent(ctx => {
            authFile(ctx, PLACES[0], {opencode: {key: 'general-first'}});
            authFile(ctx, PLACES[1], {'opencode-go': {key: 'go-second'}});
        }),
        only('general-first'),
    );
    assertEqual(
        await sent(ctx => {
            database(ctx, CREDENTIAL('opencode-go', 'from-db'));
            authFile(ctx, PLACES[0], both);
        }),
        only('from-db'),
    );
    // A general credential in the database counts as a sign-in: it comes after every file.
    assertEqual(
        await sent(ctx => {
            database(ctx, signIn(oauth()));
            authFile(ctx, PLACES[2], {opencode: {key: 'pi-general'}});
        }),
        only('pi-general'),
    );
});

test('OpenCode Go: an auth.json entry holding another object is passed over', async () => {
    assertEqual(await sent(ctx => void authFile(ctx, PLACES[0], {opencode: {key: 'x', metadata: {a: 1}}})), null);
});

test('OpenCode Go: the sign-in, with its organization, as a key or as a session', async () => {
    const meta = {orgID: 'org_1', server: 'https://console.opencode.ai'};
    assertEqual(await sentFromDb({type: 'key', key: 'general-db'}), only('general-db'));
    assertEqual(await sentFromDb({type: 'key', key: 'general-db', metadata: meta}), {key: 'general-db', org: 'org_1'});
    assertEqual(await sentFromDb(oauth({metadata: meta})), {key: 'session-token', org: 'org_1'});
    assertEqual(await sentFromDb(oauth({expires: 0})), only('session-token'));
    assertEqual(await sentFromDb(oauth({metadata: {server: 'https://opencode.ai/console'}})), only('session-token'));
});

test('OpenCode Go: an expired sign-in, another server or another type is not sent', async () => {
    assertEqual(await sentFromDb(oauth({expires: (NOW + 60) * 1000})), null, 'expires within 5 min');
    assertEqual(await sentFromDb(oauth({metadata: {server: 'https://console.example.test'}})), null);
    assertEqual(await sentFromDb({type: 'key', key: 'k', metadata: {server: 'https://self.example.test'}}), null);
    assertEqual(await sentFromDb({type: 'other', key: 'k'}), null);
});

test('OpenCode Go: of several sign-ins, the active and newest one counts', async () => {
    const got = await sent(ctx => {
        database(
            ctx,
            [
                signIn({type: 'key', key: 'inactive-newer'}, {active: 0, at: 9}),
                signIn({type: 'key', key: 'active-older'}, {at: 2}),
                signIn({type: 'key', key: 'active-newest'}, {at: 3}),
            ].join('\n'),
        );
    });
    assertEqual(got, only('active-newest'));
});

test('OpenCode Go: the variables come first, and give the organization', async () => {
    const stored = ctx => void database(ctx, CREDENTIAL('opencode-go', 'from-db'));
    assertEqual(await sent(ctx => (stored(ctx), {KEY: 'from-env', ORG: 'org_env'})), {
        key: 'from-env',
        org: 'org_env',
    });
    assertEqual(
        await sent(ctx => {
            stored(ctx);
            authFile(ctx, 'named.json', {opencode: {key: 'from-named'}});
            return {AUTH: `${ctx.home}/named.json`};
        }),
        only('from-named'),
    );
    assertEqual(await sent(ctx => (database(ctx, signIn(oauth({metadata: {orgID: 'mine'}}))), {ORG: 'other'})), {
        key: 'session-token',
        org: 'other',
    });
});

test('OpenCode Go: an organization id that could add a header is not sent', async () => {
    const got = await sent(ctx => (withKey(ctx), {ORG: 'a\r\nX-Other: 1'}));
    assertEqual(got, JSON.stringify({error: {code: 'workspace'}}));
});

test('OpenCode Go: a key with unexpected characters is not sent', async () => {
    assertEqual(await sent(ctx => void withKey(ctx, 'bad key\r\nX-Other: 1')), null);
});

// ---- Pi ----

test('Pi: the scan is stopped by its deadline and by a cancel, leaving no source', async () => {
    const hung = script(`exec sleep 30`);
    const proc = Gio.Subprocess.new([hung], Gio.SubprocessFlags.STDOUT_PIPE);
    assertEqual((await outputOf(proc, 1)).status, null);
    const cancellable = new Gio.Cancellable();
    const other = Gio.Subprocess.new([hung], Gio.SubprocessFlags.STDOUT_PIPE);
    const pending = outputOf(other, 30, cancellable);
    cancellable.cancel();
    assertEqual(pendingSourceCount(), 0);
    assertEqual((await pending).status, null);
});

const entry = (at, usage, role = 'assistant') =>
    JSON.stringify({type: 'message', id: 'x', timestamp: at, message: {role, content: [], usage}});
const iso = ageS => new Date((NOW - ageS) * 1000).toISOString();

test('Pi: tokens of assistant replies, today and in the last 7 days, skipping what is broken', async () => {
    const ctx = context();
    const sessions = `${ctx.home}/.pi/agent/sessions`;
    write(
        `${sessions}/project/a.jsonl`,
        [
            entry(iso(0), {totalTokens: 100}),
            entry(iso(3 * 86400), {input: 10, output: 20, cacheRead: 5, cacheWrite: 5}),
            entry(iso(30 * 86400), {totalTokens: 7000}),
            entry(iso(0), {totalTokens: 7000}, 'user'),
            '{"type":"message", broken',
            entry('not a date', {totalTokens: 7000}),
        ].join('\n'),
    );
    write(`${sessions}/project/notes.txt`, entry(iso(0), {totalTokens: 7000}));
    write(`${sessions}/big.jsonl`, `${'y'.repeat(3 * 1024 * 1024)}\n${entry(iso(0), {totalTokens: 1})}\n`);
    Gio.File.new_for_path(`${sessions}/loop`).make_symbolic_link(sessions, null);
    assertEqual((await report(ctx, 'pi')).spend, {today: 101, week: 141});
});

test('Pi: no sessions directory is not installed, and no sessions are zero tokens', async () => {
    const ctx = context();
    assertEqual((await read(ctx, 'pi')).code, 127);
    GLib.mkdir_with_parents(`${ctx.home}/.pi/agent/sessions`, 0o700);
    assertEqual((await report(ctx, 'pi')).spend, {today: 0, week: 0});
});

test('no runtime dependency on Herdr, and no shell script or agy conversation in the sources', () => {
    const files = ['extension.js', 'prefs.js'].map(f => Gio.File.new_for_path(`${REPO}/${f}`));
    const walk = folder => {
        const list = folder.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
        for (let info = list.next_file(null); info; info = list.next_file(null)) {
            const child = folder.get_child(info.get_name());
            if (info.get_file_type() === Gio.FileType.DIRECTORY) walk(child);
            else files.push(child);
        }
    };
    for (const folder of ['io', 'lib', 'providers', 'ui']) walk(Gio.File.new_for_path(`${REPO}/${folder}`));
    for (const file of files) {
        const text = contents(file.get_path());
        assertTrue(!/HERDR|herdr-app|from .herdr.|mods\/usage-limits/.test(text), file.get_basename());
        assertTrue(!file.get_basename().endsWith('.sh') && !/'-c'|session\/|'acp'/.test(text), file.get_basename());
    }
});
