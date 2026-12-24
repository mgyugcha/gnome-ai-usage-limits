import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assertEqual, assertTrue, tempDir} from './support.js';
import {oneLine} from '../lib/message.js';
import {parse as parseCodex} from '../providers/codex.js';
import {PROVIDERS} from '../providers/index.js';
import {createRun, beginRead, finishRead, stopRun} from '../lib/run.js';
import {serializeReadings, restoreReadings, mergeKnownWindows} from '../lib/persist.js';
import {barEntries, menuGroups, themeOf} from '../lib/model.js';
import {makeWindow, okReport} from '../lib/report.js';
import {runHelper, pendingSourceCount, KILL_AFTER_S, NO_RESULT} from '../io/runner.js';
import claude from '../providers/claude.js';
import codex from '../providers/codex.js';

const NOW = 1798000000;
const REPO = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent()
    .get_path();
const ROOT = tempDir('review');
GLib.mkdir_with_parents(`${ROOT}/helpers`, 0o700);
GLib.mkdir_with_parents(`${ROOT}/tmp`, 0o700);

// Real shape of the Codex 401 error (error.message of the app-server RPC reply).
const CODEX_TOKEN_EXPIRED =
    'failed to fetch codex rate limits: GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized; content-type=text/plain; body={\n  "error": {\n    "message": "Provided authentication token is expired. Please try signing in again.",\n    "type": "invalid_request_error",\n    "code": "token_expired",\n    "param": null\n  },\n  "status": 401, ... }';
const CODEX_TOKEN_EXPIRED_TEXT = 'Provided authentication token is expired. Please try signing in again.';

const claudeP = PROVIDERS.find(p => p.id === 'claude');
const codexP = PROVIDERS.find(p => p.id === 'codex');
const prefs = {hiddenProviders: [], hiddenWindows: [], shownWindows: [], showBars: true, showResetTime: false};
const session = percent =>
    makeWindow({id: 'session', long: '5-hour', percent, resetsAt: NOW + 7200, durationSec: 18000});
const goodReading = (windows, observedAt = NOW, plan = 'pro') => okReport(observedAt, windows, plan);
const fakeCancellable = () => ({
    cancelled: false,
    cancel() {
        this.cancelled = true;
    },
});

// ---- Codex error text ----

test('Codex 401 fixture: the menu gets the readable reason, with no URL and no JSON', () => {
    const reply = JSON.stringify({id: 2, error: {code: -32603, message: CODEX_TOKEN_EXPIRED}});
    const report = parseCodex(reply, NOW);
    assertEqual([report.status, report.message], ['error', CODEX_TOKEN_EXPIRED_TEXT]);
    for (const bad of ['http', '{', '}', 'body=', '"'])
        assertTrue(!report.message.includes(bad), `no "${bad}" in ${report.message}`);
});

test('oneLine: a body dump without a message field loses its URL and JSON', () => {
    const text =
        'failed to fetch codex rate limits: GET https://chatgpt.com/x failed: 401 Unauthorized; body={\n "error": {';
    const out = oneLine(text, 'fallback');
    assertTrue(!out.includes('http') && !out.includes('{') && !out.includes('body='), out);
    assertTrue(out.includes('401 Unauthorized'), out);
});

// ---- Stopped cycles ----

test('a read started in a stopped cycle cannot change the next cycle', () => {
    const cancellableA = fakeCancellable();
    const runA = createRun({}, cancellableA);
    const begun = beginRead(runA, claudeP, NOW);
    assertTrue(begun !== null, 'read starts');
    stopRun(runA);
    assertTrue(cancellableA.cancelled, 'cancellable of the old cycle is cancelled');

    const runB = createRun(
        {claude: {report: null, lastGood: goodReading([session(10)]), installed: true}},
        fakeCancellable(),
    );
    const late = {report: goodReading([session(99)]), lastGood: goodReading([session(99)]), installed: true};
    assertEqual(finishRead(runA, claudeP, late), false, 'late result rejected');
    assertEqual(runB.states.claude.lastGood.windows[0].percent, 10, 'next cycle untouched');
    assertEqual(runA.states.claude, undefined, 'old cycle untouched');
});

test('no new read starts in a stopped cycle, and a live cycle keeps its own reads', () => {
    const run = createRun({}, fakeCancellable());
    assertTrue(beginRead(run, claudeP, NOW) !== null, 'first read');
    assertEqual(beginRead(run, claudeP, NOW), null, 'no second read while one is in flight');
    stopRun(run);
    assertEqual(beginRead(run, codexP, NOW), null, 'stopped cycle starts nothing');
});

test('a finished read of a live cycle is applied and clears the in-flight flag', () => {
    const run = createRun({}, fakeCancellable());
    beginRead(run, claudeP, NOW);
    assertEqual(finishRead(run, claudeP, {report: null, lastGood: null, installed: false}), true);
    assertEqual(run.inFlight.claude, false);
    assertEqual(run.states.claude.installed, false);
});

// ---- Persisted readings ----

test('readings round-trip with their real observation time and no raw fields', () => {
    const states = {
        claude: {
            report: goodReading([session(24)], NOW - 600),
            lastGood: goodReading([session(24)], NOW - 600),
            installed: true,
        },
    };
    const json = serializeReadings(states, PROVIDERS);
    const parsed = JSON.parse(json);
    assertEqual(Object.keys(parsed), ['claude']);
    assertEqual(Object.keys(parsed.claude).sort(), ['observedAt', 'plan', 'spend', 'windows']);
    assertEqual(parsed.claude.observedAt, NOW - 600);
    const restored = restoreReadings(json, PROVIDERS);
    assertEqual(restored.claude.report, null, 'restored as last good only');
    assertEqual(restored.claude.lastGood.observedAt, NOW - 600);
    assertEqual(restored.claude.lastGood.windows[0].percent, 24);
});

test('a restored reading is shown dimmed in the bar, with its age in the menu', () => {
    const restored = restoreReadings(
        serializeReadings(
            {claude: {report: null, lastGood: goodReading([session(40)], NOW - 600), installed: true}},
            PROVIDERS,
        ),
        PROVIDERS,
    );
    const [entry] = barEntries(PROVIDERS, restored, prefs, NOW);
    assertEqual([entry.limits[0].text, entry.stale], ['! 40%', true]);
    const [group] = menuGroups(PROVIDERS, restored, prefs, NOW);
    assertEqual([group.status[0].text, group.status[0].lastGoodText], ['Loading…', 'Last reading 10 min ago']);
});

test('invalid saved data is ignored, never thrown', () => {
    assertEqual(restoreReadings('not json', PROVIDERS), {});
    assertEqual(restoreReadings('[]', PROVIDERS), {});
    const bad = JSON.stringify({claude: {observedAt: 'x', windows: []}, codex: {observedAt: NOW, windows: [{id: 1}]}});
    assertEqual(restoreReadings(bad, PROVIDERS), {});
});

// ---- known-windows ----

test('known-windows keeps the entries of providers without a reading now', () => {
    const stored = [
        ['codex', 'codex:primary', 'Codex · 5-hour', false],
        ['claude', 'session', '5-hour', false],
    ];
    const states = {claude: {report: null, lastGood: goodReading([session(5)]), installed: true}};
    const merged = mergeKnownWindows(stored, states, PROVIDERS);
    assertEqual(
        merged.map(e => e[0]),
        ['claude', 'codex'],
    );
    assertEqual(merged.find(e => e[0] === 'codex')[2], 'Codex · 5-hour');
});

test('known-windows replaces a provider with a new reading, without duplicates', () => {
    const stored = [['claude', 'old', 'Claude · Old', false]];
    const states = {claude: {report: null, lastGood: goodReading([session(5)]), installed: true}};
    assertEqual(mergeKnownWindows(stored, states, PROVIDERS), [['claude', 'session', '5-hour', false]]);
});

// ---- Theme ----

test('theme follows the shell variant: light only when the shell says light', () => {
    assertEqual(
        [themeOf('light'), themeOf('dark'), themeOf(''), themeOf(undefined)],
        ['light', 'dark', 'dark', 'dark'],
    );
});

// ---- Runner teardown ----

function writeHelper(name, body) {
    GLib.file_set_contents(`${ROOT}/helpers/${name}`, `#!/bin/sh\n${body}\n`);
    return `helpers/${name}`;
}

test('runner: a helper that ignores SIGTERM is killed after the grace period, and no source is left', async () => {
    const p = {id: 'stubborn', helper: writeHelper('stubborn.sh', "trap '' TERM; sleep 30")};
    const cancellable = new Gio.Cancellable();
    const started = GLib.get_monotonic_time();
    const pending = runHelper(ROOT, p, cancellable);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
        cancellable.cancel();
        return GLib.SOURCE_REMOVE;
    });
    const r = await pending;
    const elapsedS = (GLib.get_monotonic_time() - started) / 1e6;
    assertEqual([r.code, r.stdout], [NO_RESULT, '']);
    assertTrue(elapsedS >= KILL_AFTER_S && elapsedS < KILL_AFTER_S + 8, `escalated after ${elapsedS}s`);
    assertEqual(pendingSourceCount(), 0, 'no GLib source left');
});

test('runner: a finished helper leaves no deadline source behind', async () => {
    const p = {id: 'quick', helper: writeHelper('quick.sh', 'printf ok')};
    const r = await runHelper(ROOT, p, new Gio.Cancellable());
    assertEqual(r.stdout, 'ok');
    assertEqual(pendingSourceCount(), 0);
});

// ---- Helper temporaries and children ----

function withTmp(dir, fn) {
    const saved = GLib.getenv('TMPDIR');
    GLib.setenv('TMPDIR', dir, true);
    try {
        return fn();
    } finally {
        if (saved == null) GLib.unsetenv('TMPDIR');
        else GLib.setenv('TMPDIR', saved, true);
    }
}

function fixtureBin(name, body) {
    const path = `${ROOT}/bin-${name}`;
    GLib.file_set_contents(path, `#!/bin/sh\n${body}\n`);
    Gio.File.new_for_path(path).set_attribute_uint32('unix::mode', 0o755, Gio.FileQueryInfoFlags.NONE, null);
    return path;
}

const sleepMs = ms =>
    new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => (resolve(), GLib.SOURCE_REMOVE)));

// A child that already exited may linger as a zombie for a moment; poll for up to 3 s.
async function waitGone(pid) {
    for (let i = 0; i < 30; i++) {
        const [, out] = GLib.spawn_command_line_sync(`sh -c "ps -o stat= -p ${pid} || true"`);
        const stat = new TextDecoder().decode(out ?? new Uint8Array()).trim();
        if (stat === '' || stat.startsWith('Z')) return true;
        await sleepMs(100);
    }
    return false;
}

async function stopMidRead(providerId, binEnv) {
    const pidFile = `${ROOT}/pid-${providerId}`;
    const bin = fixtureBin(`${providerId}-slow`, `echo $$ > "${pidFile}"; sleep 30`);
    GLib.setenv(binEnv, bin, true);
    const cancellable = new Gio.Cancellable();
    const pending = withTmp(`${ROOT}/tmp`, () =>
        runHelper(REPO, providerId === 'claude' ? claude : codex, cancellable),
    );
    for (let i = 0; i < 50 && !GLib.file_test(pidFile, GLib.FileTest.EXISTS); i++) await sleepMs(100);
    assertTrue(
        GLib.file_test(pidFile, GLib.FileTest.EXISTS),
        'the CLI child started (so the helper had its temp directory)',
    );
    const childPid = new TextDecoder().decode(GLib.file_get_contents(pidFile)[1]).trim();
    cancellable.cancel();
    await pending;
    GLib.unsetenv(binEnv);
    return childPid;
}

test('claude helper: on stop it removes its temporary directory and ends its CLI child', async () => {
    const childPid = await stopMidRead('claude', 'AI_USAGE_LIMITS_CLAUDE_BIN');
    const dir = Gio.File.new_for_path(`${ROOT}/tmp`).enumerate_children(
        'standard::name',
        Gio.FileQueryInfoFlags.NONE,
        null,
    );
    const names = [];
    let info;
    while ((info = dir.next_file(null)) !== null) names.push(info.get_name());
    assertEqual(names, [], 'no claude-usage temp directory left');
    assertTrue(await waitGone(childPid), 'CLI child stopped');
});

test('codex helper: on stop it ends the app-server child', async () => {
    const childPid = await stopMidRead('codex', 'AI_USAGE_LIMITS_CODEX_BIN');
    assertTrue(await waitGone(childPid), 'app-server child stopped');
});

// ---- Schema: the keys exist with the types the code uses ----

test('schema: keys have the defaults and types the code reads and writes', () => {
    const source = Gio.SettingsSchemaSource.new_from_directory(
        `${REPO}/schemas`,
        Gio.SettingsSchemaSource.get_default(),
        false,
    );
    const schema = source.lookup('org.gnome.shell.extensions.ai-usage-limits', true);
    const settings = new Gio.Settings({settings_schema: schema, backend: Gio.memory_settings_backend_new()});
    assertEqual(
        [
            settings.get_string('last-readings'),
            settings.get_strv('hidden-providers'),
            settings.get_boolean('show-bars'),
        ],
        ['{}', [], true],
    );
    settings.set_string('last-readings', '{"claude":{"observedAt":1}}');
    assertEqual(settings.get_string('last-readings'), '{"claude":{"observedAt":1}}');
    const known = [
        ['claude', 'session', 'Claude · 5-hour', false],
        ['agy', '3p-5h', 'Antigravity · 5-hour · others', true],
    ];
    settings.set_value('known-windows', new GLib.Variant('a(sssb)', known));
    assertEqual(settings.get_value('known-windows').deep_unpack(), known);
});

// ---- Uninstalled providers and dimming ----

test('an uninstalled provider is not saved', () => {
    const states = {
        claude: {report: goodReading([session(10)]), lastGood: goodReading([session(10)]), installed: false},
    };
    assertEqual(serializeReadings(states, PROVIDERS), '{}');
});

test('an error is never dimmed, and the last good reading under it is marked as old', () => {
    const states = {
        claude: {
            report: {status: 'error', message: 'boom'},
            lastGood: goodReading([session(40)], NOW - 600),
            installed: true,
        },
    };
    const [group] = menuGroups(PROVIDERS, states, prefs, NOW);
    assertEqual([group.status[0].failed, group.status[0].stale, group.dimRows], [true, false, true]);
    assertEqual(group.status[0].lastGoodText, 'Last reading 10 min ago');
});

test('a live fresh reading is not dimmed; an old one is', () => {
    const fresh = {claude: {report: goodReading([session(5)]), lastGood: goodReading([session(5)]), installed: true}};
    assertEqual(menuGroups(PROVIDERS, fresh, prefs, NOW)[0].dimRows, false);
    const old = {claude: {report: goodReading([session(5)], NOW - 3600), lastGood: null, installed: true}};
    assertEqual(menuGroups(PROVIDERS, old, prefs, NOW)[0].dimRows, true);
});

// Runner regression with the real helpers: the CLI ignores TERM, so only the group-wide
// KILL can end it. The helper dies on TERM first, which is the case that used to leak the CLI.
async function waitUntil(check, timeoutMs) {
    const steps = Math.ceil(timeoutMs / 100);
    for (let i = 0; i < steps; i++) {
        if (check()) return true;
        await sleepMs(100);
    }
    return check();
}

function listDir(path) {
    const en = Gio.File.new_for_path(path).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    const names = [];
    let info;
    while ((info = en.next_file(null)) !== null) names.push(info.get_name());
    return names;
}

async function cancelWithStubbornCli(provider, binEnv) {
    const id = provider === claude ? 'claude' : 'codex';
    const dir = `${ROOT}/tmp-stubborn-${id}`;
    GLib.mkdir_with_parents(dir, 0o700);
    const pidFile = `${ROOT}/stubborn-pid-${id}`;
    const bin = fixtureBin(`${id}-stubborn`, `trap '' TERM\necho $$ > "${pidFile}"\nsleep 60`);
    GLib.setenv(binEnv, bin, true);
    const cancellable = new Gio.Cancellable();
    const pending = withTmp(dir, () => runHelper(REPO, provider, cancellable));
    const started = await waitUntil(() => GLib.file_test(pidFile, GLib.FileTest.EXISTS), 10000);
    assertTrue(started, `${id}: the stubborn CLI started`);
    const childPid = new TextDecoder().decode(GLib.file_get_contents(pidFile)[1]).trim();
    assertTrue(isAlive(childPid), `${id}: the CLI is alive before the stop`);
    cancellable.cancel();
    await pending;
    GLib.unsetenv(binEnv);
    const gone = await waitUntil(() => !isAlive(childPid), 10000);
    return {gone, leftovers: listDir(dir)};
}

const isAlive = pid => {
    const [, out] = GLib.spawn_command_line_sync(`sh -c "ps -o stat= -p ${pid} 2>/dev/null || true"`);
    const stat = new TextDecoder().decode(out ?? new Uint8Array()).trim();
    return stat !== '' && !stat.startsWith('Z');
};

test('regression: Claude helper, CLI ignores TERM: the whole group ends and the temp dir is removed', async () => {
    const r = await cancelWithStubbornCli(claude, 'AI_USAGE_LIMITS_CLAUDE_BIN');
    assertTrue(r.gone, 'the CLI child is gone');
    assertEqual(r.leftovers, [], 'no temp dir left');
    assertEqual(pendingSourceCount(), 0, 'no GLib source left');
});

test('regression: Codex helper, CLI ignores TERM: the whole group ends and the temp dir is removed', async () => {
    const r = await cancelWithStubbornCli(codex, 'AI_USAGE_LIMITS_CODEX_BIN');
    assertTrue(r.gone, 'the CLI child is gone');
    assertEqual(r.leftovers, [], 'no temp dir left');
    assertEqual(pendingSourceCount(), 0, 'no GLib source left');
});
