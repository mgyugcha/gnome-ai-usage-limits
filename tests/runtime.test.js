import {test, assertEqual, assertTrue} from './support.js';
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
import {serializeReadings, restoreReadings} from '../lib/persist.js';
import {okReport, spendReport, errorReport} from '../lib/report.js';
import {readPrefs, isWindowOnBar, withItem, windowKey} from '../lib/prefs.js';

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

// ---- Reading again after enable() ----

const byId = id => PROVIDERS.find(p => p.id === id);
const T = 1798000000;
const window = {id: 'session', long: '5-hour', percent: 5, resetsAt: T + 3600, durationSec: 18000};
const limits = at => ({report: okReport(at, [window]), lastGood: okReport(at, [window]), installed: true});
const tokens = at => ({report: spendReport(at, 1, 2), lastGood: spendReport(at, 1, 2), installed: true});

// What a disable() saves and the next enable() makes of it, at time T.
function resumed(states) {
    const saved = restoreReadings(serializeReadings(states, PROVIDERS), PROVIDERS);
    const run = createRun(saved, null, PROVIDERS, T);
    return {run, due: dueReads(run, PROVIDERS, T).map(p => p.id)};
}
const waits = (states, id) => !resumed(states).due.includes(id);

test('enable: a provider with a recent reading waits the rest of its interval, and shows it as current', () => {
    const {run, due} = resumed({claude: limits(T - 200)});
    assertEqual(due.includes('claude'), false);
    assertEqual(run.states.claude.report.status, 'ok');
    assertEqual(dueReads(run, [byId('claude')], T + 99), []);
    assertEqual(dueReads(run, [byId('claude')], T + 100).length, 1);
    assertTrue(beginRead(run, byId('claude'), T) !== null, 'Refresh and turning it on still read at once');
});

test('enable: 5 min for most providers and 15 min for Antigravity', () => {
    assertEqual(
        [waits({claude: limits(T - 299)}, 'claude'), waits({claude: limits(T - 300)}, 'claude')],
        [true, false],
    );
    assertEqual([waits({agy: limits(T - 899)}, 'agy'), waits({agy: limits(T - 900)}, 'agy')], [true, false]);
});

test('enable: no saved reading or one from the future is read at once', () => {
    assertEqual(waits({}, 'claude'), false);
    assertEqual(waits({claude: limits(T + 60)}, 'claude'), false);
});

test('enable: a failed read is read at once, also after a second disable() without reading', () => {
    const failed = {...limits(T - 10), report: errorReport('x')};
    assertEqual(waits({claude: failed}, 'claude'), false);
    const {run} = resumed({claude: failed});
    assertEqual([run.states.claude.report, waits(run.states, 'claude')], [null, false]);
    assertEqual(waits({claude: limits(T - 10)}, 'claude'), true);
});

test('enable: each of the two OpenCode reads has its own time', () => {
    const {due} = resumed({'opencode-go': limits(T - 30), opencode: tokens(T - 600)});
    assertEqual([due.includes('opencode-go'), due.includes('opencode')], [false, true]);
    const other = resumed({'opencode-go': limits(T - 600), opencode: tokens(T - 30)}).due;
    assertEqual([other.includes('opencode-go'), other.includes('opencode')], [true, false]);
});
