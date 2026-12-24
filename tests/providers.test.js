import {test, assertEqual} from './support.js';
import {parse as parseClaude} from '../providers/claude.js';
import {parse as parseCodex} from '../providers/codex.js';
import {parse as parseAgy} from '../providers/agy.js';
import {parse as parseOpencodeGo} from '../providers/opencode-go.js';
import {parse as parseOpencode} from '../providers/opencode.js';
import {parse as parsePi} from '../providers/pi.js';
import {oneLine} from '../lib/message.js';
import {fetchedState, crashedState, NEVER_FETCHED} from '../lib/fetch-state.js';
import claude from '../providers/claude.js';
import codex from '../providers/codex.js';
import agy from '../providers/agy.js';
import opencodeGo from '../providers/opencode-go.js';
import pi from '../providers/pi.js';

const NOW = 1798000000;

test('claude: 5-hour and weekly limits from the CLI control reply', () => {
    const reply = JSON.stringify({
        type: 'control_response',
        response: {
            subtype: 'success',
            response: {
                rate_limits: {
                    limits: [
                        {kind: 'session', percent: 24, resets_at: '2026-12-23T15:00:00Z'},
                        {kind: 'weekly_all', percent: 60, resets_at: '2026-12-28T10:00:00Z'},
                    ],
                },
                subscription_type: 'pro',
            },
        },
    });
    const report = parseClaude(reply, NOW);
    assertEqual(report.status, 'ok');
    assertEqual(report.plan, 'pro');
    assertEqual(
        report.windows.map(w => [w.id, w.long, w.percent]),
        [
            ['session', '5-hour', 24],
            ['weekly_all', 'Weekly', 60],
        ],
    );
});

test('claude: missing reply is a short error', () => {
    const report = parseClaude('garbage', NOW);
    assertEqual([report.status, report.message], ['error', 'No reply from the claude CLI']);
});

test('codex: rate limits from the app-server reply, default limit first', () => {
    const reply = JSON.stringify({
        id: 2,
        result: {
            rateLimits: {
                planType: 'plus',
                primary: {usedPercent: 24, windowDurationMins: 300, resetsAt: NOW + 60},
                secondary: {usedPercent: 10, windowDurationMins: 10080, resetsAt: NOW + 600},
            },
        },
    });
    const report = parseCodex(reply, NOW);
    assertEqual(report.status, 'ok');
    assertEqual(
        report.windows.map(w => [w.id, w.long, w.percent]),
        [
            ['codex:primary', '5-hour', 24],
            ['codex:secondary', 'Weekly', 10],
        ],
    );
});

test('oneLine never returns raw JSON or several lines', () => {
    assertEqual(oneLine('Unauthorized\n{\n  "x": 1\n}', 'fallback'), 'Unauthorized');
    assertEqual(oneLine('{\n  "error": {', 'fallback'), 'fallback');
    assertEqual(oneLine('  \n  ', 'fallback'), 'fallback');
    assertEqual(oneLine('x'.repeat(200), 'f').length, 120);
    assertEqual(oneLine('{"error":{"message":"Plan expired"}}', 'f'), 'Plan expired');
});

test('agy: a signed-out reply is unavailable with a clear message', () => {
    const report = parseAgy(JSON.stringify({problem: 'signed-out'}), NOW);
    assertEqual([report.status, report.message], ['error', 'Sign in to agy to see its limits']);
});

test('agy: buckets with a remaining fraction become used percentages, ordered', () => {
    const lines = [
        JSON.stringify({
            status: 'SUCCESS',
            command: {
                data: {
                    groups: [
                        {
                            buckets: [
                                {id: '3p-weekly', remaining_fraction: 0.5, reset_time: '2026-12-28T10:00:00Z'},
                                {id: 'gemini-5h', remaining_fraction: 0.76, reset_time: '2026-12-23T15:00:00Z'},
                            ],
                        },
                    ],
                },
            },
        }),
    ].join('\n');
    const report = parseAgy(lines, NOW);
    assertEqual(report.status, 'ok');
    assertEqual(report.plan, null);
    assertEqual(
        report.windows.map(w => [w.id, w.long, Math.round(w.percent)]),
        [
            ['gemini-5h', '5-hour', 24],
            ['3p-weekly', 'Weekly · others', 50],
        ],
    );
    assertEqual(report.windows[1].offBarByDefault, true);
});

test('opencode-go: three meters from the usage endpoint', () => {
    const body = JSON.stringify({
        usage: {
            rolling: {percent: 30, resetsAt: NOW + 100},
            weekly: {percent: 50, resetsAt: NOW + 200},
            monthly: {percent: 10, resetsAt: NOW + 300},
        },
    });
    const report = parseOpencodeGo(body, NOW);
    assertEqual(
        report.windows.map(w => [w.long, w.percent]),
        [
            ['5-hour', 30],
            ['Weekly', 50],
            ['Monthly', 10],
        ],
    );
});

test('opencode-go: helper error codes are translated, unknown messages are shortened', () => {
    assertEqual(
        parseOpencodeGo(JSON.stringify({error: {code: 'rejected'}}), NOW).message,
        'OpenCode Go rejected the key',
    );
    assertEqual(
        parseOpencodeGo(JSON.stringify({error: {code: 'http', status: '503'}}), NOW).message,
        'OpenCode Go answered HTTP 503',
    );
    assertEqual(
        parseOpencodeGo(JSON.stringify({error: {code: 'workspace'}}), NOW).message,
        'The OpenCode Go workspace id has invalid characters',
    );
    assertEqual(parseOpencodeGo(JSON.stringify({error: {message: 'a\nb'}}), NOW).message, 'a');
    assertEqual(
        parseOpencodeGo(JSON.stringify({error: {code: 'constructor'}}), NOW).message,
        'No reply from OpenCode Go',
    );
});

test('opencode: today and week token totals', () => {
    const body = JSON.stringify({
        today: {tokens: {input: 100, output: 50, reasoning: 0, cache: {read: 10, write: 5}}},
        week: {tokens: {input: 1000, output: 500}},
    });
    const report = parseOpencode(body, NOW);
    assertEqual([report.status, report.spend], ['ok', {today: 165, week: 1500}]);
});

test('pi: sums tokens of today and of the last 7 days from session lines', () => {
    const at = NOW - 60;
    const iso = new Date(at * 1000).toISOString().replace(/\.\d{3}Z$/, '.000Z');
    const old = new Date((NOW - 3 * 86400) * 1000).toISOString().replace(/\.\d{3}Z$/, '.000Z');
    const report = parsePi(`${iso} 100\n${old} 40\nnot a line\n`, NOW);
    assertEqual(report.spend.week >= 100 && report.spend.week <= 140, true, 'week includes the recent line');
    assertEqual(report.spend.today >= 100 && report.spend.today <= 140, true, 'today includes the recent line');
});

test('fetch-state: exit 127 means not installed, and keeps no reading', () => {
    const state = fetchedState(NEVER_FETCHED, claude, {code: 127, stdout: ''}, NOW);
    assertEqual([state.installed, state.report], [false, null]);
});

test('fetch-state: a failed helper keeps the last good reading and reports one line', () => {
    const good = fetchedState(
        NEVER_FETCHED,
        claude,
        {
            code: 0,
            stdout: '{}\n'.replace(
                '{}',
                JSON.stringify({
                    type: 'control_response',
                    response: {subtype: 'success', response: {rate_limits: {limits: [{kind: 'session', percent: 5}]}}},
                }),
            ),
        },
        NOW,
    );
    const bad = fetchedState(good, claude, {code: 1, stdout: ''}, NOW + 300);
    assertEqual(bad.report.status, 'error');
    assertEqual(bad.lastGood.observedAt, NOW);
});

test('fetch-state: a crash is reported without losing the last good reading', () => {
    const good = fetchedState(
        NEVER_FETCHED,
        claude,
        {
            code: 0,
            stdout: JSON.stringify({
                type: 'control_response',
                response: {subtype: 'success', response: {rate_limits: {limits: [{kind: 'session', percent: 5}]}}},
            }),
        },
        NOW,
    );
    const crashed = crashedState(good, claude);
    assertEqual([crashed.report.message, crashed.lastGood.observedAt], ["Couldn't read usage", NOW]);
});

test('fetch-state: an unexpected reply shows a fixed message, not the internal error', () => {
    const reply = JSON.stringify({id: 2, result: {rateLimitsByLimitId: {codex: null}}});
    let state;
    try {
        state = fetchedState(NEVER_FETCHED, codex, {code: 0, stdout: reply}, NOW);
    } catch {
        state = crashedState(NEVER_FETCHED, codex);
    }
    assertEqual([state.report.status, state.report.message], ['error', "Couldn't read usage"]);
    assertEqual(crashedState(NEVER_FETCHED, pi).report.message, "Couldn't count Pi tokens");
});

test('fetch-state: spend helper failures use the translated provider name', () => {
    const state = fetchedState(NEVER_FETCHED, pi, {code: 1, stdout: ''}, NOW);
    assertEqual(state.report.message, "Couldn't count Pi tokens");
});

test('providers: ids and helper paths are the expected ones', () => {
    assertEqual(
        [claude, codex, agy, opencodeGo, pi].map(p => [p.id, p.helper]),
        [
            ['claude', 'helpers/claude-usage.sh'],
            ['codex', 'helpers/codex-limits.sh'],
            ['agy', 'helpers/agy-limits.sh'],
            ['opencode-go', 'helpers/opencode-go.sh'],
            ['pi', 'helpers/pi-spend.sh'],
        ],
    );
});
