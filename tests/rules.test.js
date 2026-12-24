import {test, assertEqual, assertTrue} from './support.js';
import {offBarByDefaultFor} from '../lib/limit-rules.js';
import {labelOf} from '../lib/labels.js';
import {restoreReadings} from '../lib/persist.js';
import {knownLimits, limitTitle, limitRowWrite, isWindowOnBar, canTurnOnLimit} from '../lib/prefs.js';
import {barEntries, menuGroups} from '../lib/model.js';
import {PROVIDERS} from '../providers/index.js';

const NOW = 1798000000;
const HOUR = 3600;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const prefs = {hiddenProviders: [], hiddenWindows: [], shownWindows: [], showBars: true, showResetTime: false};

const SAVED = JSON.stringify({
    claude: {
        plan: 'pro',
        observedAt: NOW,
        spend: null,
        windows: [
            {
                id: 'session',
                long: '5-hour',
                percent: 44,
                resetsAt: NOW + 2 * HOUR,
                durationSec: 5 * HOUR,
            },
            {
                id: 'weekly_all',
                long: 'Weekly',
                percent: 54,
                resetsAt: NOW + 3 * DAY,
                durationSec: WEEK,
            },
        ],
    },
    'opencode-go': {
        plan: null,
        observedAt: NOW,
        spend: null,
        windows: [
            {
                id: 'session',
                long: '5-hour',
                percent: 44,
                resetsAt: NOW + 2 * HOUR,
                durationSec: 5 * HOUR,
            },
            {
                id: 'weekly',
                long: 'Weekly',
                percent: 54,
                resetsAt: NOW + 3 * DAY,
                durationSec: WEEK,
            },
            {
                id: 'monthly',
                long: 'Monthly',
                percent: 12,
                resetsAt: NOW + 20 * DAY,
                durationSec: null,
            },
        ],
    },
});

const SAVED_AGY = JSON.stringify({
    agy: {
        plan: null,
        observedAt: NOW,
        spend: null,
        windows: [
            {
                id: 'gemini-5h',
                long: '5-hour',
                percent: 20,
                resetsAt: NOW + HOUR,
                durationSec: 5 * HOUR,
            },
            {
                id: '3p-5h',
                long: '5-hour · others',
                percent: 95,
                resetsAt: NOW + HOUR,
                durationSec: 5 * HOUR,
            },
        ],
    },
});

const entryOf = (entries, name) => entries.find(e => e.accessibleName.startsWith(`${name}:`));
const windowOf = (states, providerId, id) => states[providerId].lastGood.windows.find(w => w.id === id);

test('monthly Go limit: never on the bar nor in preferences, even if a key asks for it', () => {
    const restored = restoreReadings(SAVED, PROVIDERS);
    const monthly = windowOf(restored, 'opencode-go', 'monthly');
    const key = 'opencode-go|monthly';
    const saved = [
        {...prefs, shownWindows: [key]},
        {...prefs, hiddenWindows: [key]},
        {...prefs, shownWindows: [key], hiddenWindows: ['opencode-go|session', 'opencode-go|weekly']},
    ];
    for (const p of saved) {
        assertEqual(isWindowOnBar(p, 'opencode-go', monthly), false);
        assertEqual(JSON.stringify(barEntries(PROVIDERS, restored, p, NOW)).includes('12%'), false);
        assertEqual(knownLimits([['opencode-go', 'monthly', 'Monthly', true]], restored), []);
    }
    const known = ['session', 'weekly', 'monthly'].map(id => ({id, offBarByDefault: false}));
    assertTrue(
        canTurnOnLimit({...prefs, shownWindows: [key]}, 'opencode-go', known, 'weekly'),
        'monthly takes no slot',
    );
});

test('monthly Go limit: still a row of the menu', () => {
    const [group] = menuGroups(PROVIDERS, restoreReadings(SAVED, PROVIDERS), prefs, NOW).filter(
        g => g.providerId === 'opencode',
    );
    assertEqual(
        group.rows.map(r => r.label),
        ['5-hour', 'Weekly', 'Monthly'],
    );
});

test('restore: the top bar shows 44 % · 54 % for Go and Claude, and no 12 %', () => {
    const restored = restoreReadings(SAVED, PROVIDERS);
    const entries = barEntries(PROVIDERS, restored, prefs, NOW);
    for (const name of ['Claude', 'OpenCode']) {
        const entry = entryOf(entries, name);
        // The leading '! ' marks a restored reading (old until the first good read).
        assertEqual(
            entry.limits.map(l => l.text.replace('! ', '')),
            ['44%', '54%'],
            name,
        );
    }
    assertEqual(JSON.stringify(entries).includes('12%'), false, 'monthly is not in the bar');
});

test('known-windows: the default comes from the code, not from the saved flag', () => {
    const restored = restoreReadings(SAVED, PROVIDERS);
    const known = [
        ['opencode-go', 'session', '5-hour', false],
        ['opencode-go', 'weekly', 'Weekly', false],
        ['opencode-go', 'monthly', 'Monthly', false],
        ['claude', 'weekly_all', 'Weekly', false],
    ];
    assertEqual(
        knownLimits(known, restored).map(l => [l.id, l.offBarByDefault]),
        [
            ['session', false],
            ['weekly', false],
            ['weekly_all', false],
        ],
    );
});

test('known-windows: a saved label of another language is replaced by the current one', () => {
    const restored = restoreReadings(SAVED, PROVIDERS);
    assertEqual(knownLimits([['opencode-go', 'weekly', 'Semanal', false]], restored)[0].label, 'Weekly');
});

test('preferences titles: OpenCode Go is listed as OpenCode, with the real provider names', () => {
    const restored = restoreReadings(SAVED, PROVIDERS);
    const [go] = knownLimits([['opencode-go', 'weekly', 'Weekly', false]], restored);
    assertEqual(limitTitle(PROVIDERS, go.providerId, go.label), 'OpenCode · Weekly');
    assertEqual(limitTitle(PROVIDERS, 'claude', 'Weekly · Opus'), 'Claude · Weekly · Opus');
    assertEqual(limitTitle(PROVIDERS, 'codex', '5-hour'), 'Codex · 5-hour');
    assertEqual(limitTitle(PROVIDERS, 'unknown', 'x'), 'unknown · x');
});

test('restore: an Antigravity third-party limit is off and labeled from its id', () => {
    const w = restoreReadings(SAVED_AGY, PROVIDERS).agy.lastGood.windows;
    assertEqual(
        w.map(x => [x.id, x.offBarByDefault, x.long]),
        [
            ['gemini-5h', false, '5-hour'],
            ['3p-5h', true, '5-hour · others'],
        ],
    );
});

test('disabled provider: its limits are not in the bar, and the top-bar default still holds once it is on', () => {
    const restored = restoreReadings(SAVED_AGY, PROVIDERS);
    const off = {...prefs, hiddenProviders: ['agy']};
    assertEqual(
        barEntries(PROVIDERS, restored, off, NOW).some(e => e.accessibleName.startsWith('Antigravity:')),
        false,
    );
    const on = entryOf(barEntries(PROVIDERS, restored, prefs, NOW), 'Antigravity');
    assertEqual(
        on.limits.map(l => l.text.replace('! ', '')),
        ['20%'],
        'the third-party limit stays off',
    );
    const optedIn = {...prefs, shownWindows: ['agy|3p-5h']};
    const optIn = entryOf(barEntries(PROVIDERS, restored, optedIn, NOW), 'Antigravity');
    assertEqual(
        optIn.limits.map(l => l.text.replace('! ', '')),
        ['20%', '95%'],
    );
});

test('disabled provider: a preferences row shows and writes its limit under the same key', () => {
    const restored = restoreReadings(SAVED_AGY, PROVIDERS);
    const [item] = knownLimits([['agy', '3p-5h', 'Antigravity · 5-hour · others', false]], restored);
    assertEqual([item.label, item.offBarByDefault], ['5-hour · others', true]);
    const off = {...prefs, hiddenProviders: ['agy']};
    assertEqual(isWindowOnBar(off, 'agy', item), false);
    assertEqual(limitRowWrite(item, off, true), {setting: 'shown-windows', value: ['agy|3p-5h']});
    assertEqual(limitRowWrite(item, {...off, shownWindows: ['agy|3p-5h']}, false), {
        setting: 'shown-windows',
        value: [],
    });
});

test('disabled provider: a default-on row of the same provider writes to hidden-windows', () => {
    const restored = restoreReadings(SAVED_AGY, PROVIDERS);
    const [item] = knownLimits([['agy', 'gemini-5h', '5-hour', false]], restored);
    const off = {...prefs, hiddenProviders: ['agy']};
    assertEqual(isWindowOnBar(off, 'agy', item), true);
    assertEqual(limitRowWrite(item, off, false), {setting: 'hidden-windows', value: ['agy|gemini-5h']});
});

test('known-windows without any saved reading: the Antigravity label and default come from the id', () => {
    const [item] = knownLimits([['agy', '3p-5h', 'Antigravity · 5-hour · others', false]], {});
    assertEqual([item.label, item.offBarByDefault], ['5-hour · others', true]);
});

test('labels: Codex model limits keep the text they were saved with; Antigravity is built from the id', () => {
    const saved = JSON.stringify({
        codex: {
            plan: null,
            observedAt: NOW,
            spend: null,
            windows: [
                {
                    id: 'codex:primary',
                    long: 'Límite de 5 horas',
                    percent: 10,
                    resetsAt: NOW + HOUR,
                    durationSec: 5 * HOUR,
                },
                {
                    id: 'codex_bengal:secondary',
                    long: 'Bengal · Semanal',
                    percent: 20,
                    resetsAt: NOW + DAY,
                    durationSec: WEEK,
                },
            ],
        },
        agy: {
            plan: null,
            observedAt: NOW,
            spend: null,
            windows: [
                {
                    id: 'gemini-weekly',
                    long: 'Semanal',
                    percent: 40,
                    resetsAt: NOW + DAY,
                    durationSec: WEEK,
                },
            ],
        },
    });
    const restored = restoreReadings(saved, PROVIDERS);
    const codex = restored.codex.lastGood.windows;
    assertEqual([codex[0].long, codex[0].offBarByDefault], ['5-hour', false]);
    assertEqual([codex[1].long, codex[1].offBarByDefault], ['Bengal · Semanal', true]);
    const agy = restored.agy.lastGood.windows;
    assertEqual([agy[0].long, agy[0].offBarByDefault], ['Weekly', false]);
});

test('labels: a window whose parts cannot be read keeps the label the provider gave', () => {
    assertEqual(labelOf('codex', {id: 'codex:primary', durationSec: null}), null);
    assertEqual(labelOf('claude', {id: 'other', durationSec: null}), null);
});

test("rule: each provider's limits that stay off until turned on", () => {
    assertEqual(
        [
            offBarByDefaultFor('claude', {id: 'weekly_scoped:Opus'}),
            offBarByDefaultFor('claude', {id: 'weekly_all'}),
            offBarByDefaultFor('claude', {id: 'session'}),
        ],
        [true, false, false],
    );
    assertEqual(
        [
            offBarByDefaultFor('codex', {id: 'codex:primary', durationSec: 5 * HOUR}),
            offBarByDefaultFor('codex', {id: 'codex:secondary', durationSec: WEEK}),
            offBarByDefaultFor('codex', {id: 'codex:tertiary', durationSec: 30 * DAY}),
            offBarByDefaultFor('codex', {id: 'codex:primary', durationSec: null}),
            offBarByDefaultFor('codex', {id: 'codex_bengal:secondary', durationSec: WEEK}),
        ],
        [false, false, true, false, true],
    );
    assertEqual(
        [
            offBarByDefaultFor('agy', {id: '3p-5h'}),
            offBarByDefaultFor('agy', {id: 'gemini-5h'}),
            offBarByDefaultFor('agy', {id: '5h'}),
        ],
        [true, false, false],
    );
});

test('rule: a provider with no such rule keeps its windows on', () => {
    assertEqual(offBarByDefaultFor('pi', {id: 'anything'}), false);
});

test('labels: Claude and OpenCode Go 5-hour and weekly limits are named from the id, with the provider off', () => {
    assertEqual(labelOf('claude', {id: 'session', durationSec: null}), '5-hour');
    assertEqual(labelOf('claude', {id: 'weekly_all', durationSec: null}), 'Weekly');
    assertEqual(labelOf('opencode-go', {id: 'session', durationSec: null}), '5-hour');
    assertEqual(labelOf('opencode-go', {id: 'weekly', durationSec: null}), 'Weekly');
    const restored = restoreReadings(SAVED, PROVIDERS);
    const [item] = knownLimits([['claude', 'weekly_all', 'Weekly', false]], {});
    assertEqual([item.label, restored.claude.lastGood.windows[1].long], ['Weekly', 'Weekly']);
});

test('known-windows: a Codex default limit with no saved length uses the saved offBar as its fallback', () => {
    const saved = [
        ['codex', 'codex:primary', '5-hour', true],
        ['codex', 'codex:secondary', 'Weekly', false],
    ];
    assertEqual(
        knownLimits(saved, {}).map(l => [l.id, l.offBarByDefault]),
        [
            ['codex:primary', true],
            ['codex:secondary', false],
        ],
    );
    const withLength = {codex: {lastGood: {windows: [{id: 'codex:primary', long: '5-hour', durationSec: 5 * HOUR}]}}};
    assertEqual(
        knownLimits([['codex', 'codex:primary', '5-hour', true]], withLength)[0].offBarByDefault,
        false,
        'the length decides when it is saved',
    );
});
