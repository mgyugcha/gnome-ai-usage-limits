import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assertEqual, assertTrue, tempDir} from './support.js';
import {runHelper, NO_RESULT} from '../io/runner.js';
import {
    dueProviders,
    refreshCoolingDown,
    FETCH_EVERY_S,
    NOT_INSTALLED_FETCH_EVERY_S,
    REFRESH_COOLDOWN_S,
    createRun,
    beginRead,
    finishRead,
    dueReads,
} from '../lib/run.js';
import {PROVIDERS} from '../providers/index.js';
import {readPrefs, isWindowOnBar, withItem, windowKey} from '../lib/prefs.js';

const ROOT = tempDir('runtime');
GLib.mkdir_with_parents(`${ROOT}/helpers`, 0o700);

function writeHelper(name, body) {
    GLib.file_set_contents(`${ROOT}/helpers/${name}`, `#!/bin/sh\n${body}\n`);
    return `helpers/${name}`;
}

const fake = (name, body) => ({id: name, helper: writeHelper(`${name}.sh`, body)});

test('runner: stdout and exit code of a helper', async () => {
    const p = fake('ok', 'printf "hello\\n"; exit 0');
    const r = await runHelper(ROOT, p);
    assertEqual([r.code, r.stdout], [0, 'hello\n']);
});

test('runner: exit 127 is passed through unchanged (not installed)', async () => {
    const p = fake('missing', 'exit 127');
    const r = await runHelper(ROOT, p);
    assertEqual(r.code, 127);
});

test('runner: a missing helper file is an exit code, not a crash', async () => {
    const r = await runHelper(ROOT, {id: 'nope', helper: 'helpers/does-not-exist.sh'});
    assertTrue(r.code !== 0, 'non-zero exit');
    assertEqual(r.stdout, '');
});

test('runner: cancellation stops a running helper quickly and resolves without output', async () => {
    const p = fake('slow', 'sleep 30; printf "late"');
    const cancellable = new Gio.Cancellable();
    const started = GLib.get_monotonic_time();
    const pending = runHelper(ROOT, p, cancellable);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
        cancellable.cancel();
        return GLib.SOURCE_REMOVE;
    });
    const r = await pending;
    const elapsedS = (GLib.get_monotonic_time() - started) / 1e6;
    assertEqual([r.code, r.stdout], [NO_RESULT, ''], 'killed, no output');
    assertTrue(elapsedS < 10, `returned in ${elapsedS}s`);
});

test('runner: an already-cancelled token kills the helper right away', async () => {
    const p = fake('slow2', 'sleep 30');
    const cancellable = new Gio.Cancellable();
    cancellable.cancel();
    const r = await runHelper(ROOT, p, cancellable);
    assertEqual(r.code, NO_RESULT);
});

test('schedule: 5 min per installed provider, 1 h while not installed', () => {
    const providers = [{id: 'a'}, {id: 'b'}];
    const states = {a: {installed: true}, b: {installed: false}};
    const last = {a: 1000, b: 1000};
    assertEqual(dueProviders(providers, states, last, 1000 + FETCH_EVERY_S - 1).length, 0);
    assertEqual(
        dueProviders(providers, states, last, 1000 + FETCH_EVERY_S).map(p => p.id),
        ['a'],
    );
    assertEqual(
        dueProviders(providers, states, last, 1000 + NOT_INSTALLED_FETCH_EVERY_S).map(p => p.id),
        ['a', 'b'],
    );
});

test('schedule: a provider that declares its cadence is read on it (Antigravity, 15 min)', () => {
    const agy = PROVIDERS.find(p => p.id === 'agy');
    const claude = PROVIDERS.find(p => p.id === 'claude');
    const due = at => dueProviders([claude, agy], {}, {claude: 1000, agy: 1000}, 1000 + at).map(p => p.id);
    assertEqual(
        PROVIDERS.filter(p => p.everyS).map(p => [p.id, p.everyS]),
        [['agy', 900]],
    );
    assertEqual([due(5 * 60), due(15 * 60 - 1), due(15 * 60)], [['claude'], ['claude'], ['claude', 'agy']]);
});

test('Refresh and turning a provider back on read at once, whatever the cadence', () => {
    const agy = PROVIDERS.find(p => p.id === 'agy');
    const run = createRun({}, null);
    beginRead(run, agy, 1000);
    finishRead(run, agy, {installed: true});
    assertEqual(dueReads(run, [agy], 1001), []);
    assertTrue(beginRead(run, agy, 1001) !== null, 'not tied to the cadence');
});

test('no helper opens an agy conversation: no "acp" and no "session/" anywhere in helpers/', () => {
    const repo = Gio.File.new_for_uri(import.meta.url)
        .get_parent()
        .get_parent();
    const files = [];
    const walk = dir => {
        const list = dir.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
        for (let info = list.next_file(null); info; info = list.next_file(null)) {
            const child = dir.get_child(info.get_name());
            if (info.get_file_type() === Gio.FileType.DIRECTORY) walk(child);
            else files.push(child);
        }
    };
    walk(repo.get_child('helpers'));
    assertTrue(files.length > 5, 'helpers were listed');
    for (const file of files) {
        const text = new TextDecoder().decode(file.load_contents(null)[1]);
        assertTrue(!/acp|session\//i.test(text), file.get_basename());
    }
});

test('schedule: manual refresh has a 30 s cooldown', () => {
    assertEqual(refreshCoolingDown(null, 100), false);
    assertEqual(refreshCoolingDown(100, 100 + REFRESH_COOLDOWN_S - 1), true);
    assertEqual(refreshCoolingDown(100, 100 + REFRESH_COOLDOWN_S), false);
});

test('prefs: window keys and the off-by-default rule', () => {
    const prefs = {
        hiddenProviders: [],
        hiddenWindows: ['claude|weekly_all'],
        shownWindows: ['agy|3p-5h'],
        showBars: true,
        showResetTime: false,
    };
    assertEqual(windowKey('claude', 'weekly_all'), 'claude|weekly_all');
    assertEqual(isWindowOnBar(prefs, 'claude', {id: 'weekly_all'}), false);
    assertEqual(isWindowOnBar(prefs, 'claude', {id: 'session'}), true);
    assertEqual(isWindowOnBar(prefs, 'agy', {id: '3p-5h', offBarByDefault: true}), true);
    assertEqual(isWindowOnBar(prefs, 'agy', {id: '3p-weekly', offBarByDefault: true}), false);
});

test('prefs: withItem adds once and removes cleanly', () => {
    assertEqual(withItem(['a'], 'b', true), ['a', 'b']);
    assertEqual(withItem(['a', 'b'], 'b', true), ['a', 'b']);
    assertEqual(withItem(['a', 'b'], 'a', false), ['b']);
});

test('prefs: readPrefs maps GSettings keys to plain data', () => {
    const values = {
        'hidden-providers': ['pi'],
        'hidden-windows': [],
        'shown-windows': ['x|y'],
        'show-bars': false,
        'show-reset-time': true,
    };
    const settings = {
        get_strv: k => values[k],
        get_boolean: k => values[k],
    };
    assertEqual(readPrefs(settings), {
        hiddenProviders: ['pi'],
        hiddenWindows: [],
        shownWindows: ['x|y'],
        showBars: false,
        showResetTime: true,
    });
});
