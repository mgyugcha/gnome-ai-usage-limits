import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assertEqual, assertTrue} from './support.js';
import {oneLine} from '../lib/message.js';
import {parse as parseCodex} from '../providers/codex.js';
import {PROVIDERS} from '../providers/index.js';
import {createRun, beginRead, finishRead, stopRun} from '../lib/run.js';
import {serializeReadings, restoreReadings, mergeKnownWindows} from '../lib/persist.js';
import {barEntries, menuGroups, themeOf} from '../lib/model.js';
import {makeWindow, okReport} from '../lib/report.js';

const NOW = 1798000000;
const REPO = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent()
    .get_path();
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
