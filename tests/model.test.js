import Gio from 'gi://Gio';

import {test, assertEqual, assertTrue} from './support.js';
import {barEntries, barLimits, menuGroups, updatedText} from '../lib/model.js';
import {enabledProviders, newlyEnabled, MAX_BAR_LIMITS} from '../lib/prefs.js';
import {createRun, dueReads, beginRead, finishRead} from '../lib/run.js';
import {nextState} from '../lib/fetch-state.js';
import {makeWindow, okReport, errorReport} from '../lib/report.js';
import {PROVIDERS as REAL_PROVIDERS} from '../providers/index.js';

const NOW = 1798000000;
const HOUR = 3600;
const WEEK = 7 * 24 * HOUR;
const claudeLike = {id: 'claude', name: 'Claude', icon: 'claude-symbolic.svg', kind: 'limits'};
const codexLike = {id: 'codex', name: 'Codex', icon: 'codex-symbolic.svg', kind: 'limits'};
const agyLike = {id: 'agy', name: 'Antigravity', icon: 'agy-symbolic.svg', kind: 'limits'};
const opencodeSpend = {
    id: 'opencode',
    name: 'OpenCode',
    userId: 'opencode',
    userName: 'OpenCode',
    icon: 'opencode-symbolic.svg',
    kind: 'spend',
    failedText: () => "Couldn't read the tokens",
};
const opencodeGo = {
    id: 'opencode-go',
    name: 'OpenCode Go',
    userId: 'opencode',
    userName: 'OpenCode',
    icon: 'opencode-symbolic.svg',
    kind: 'limits',
    failedText: () => "Couldn't read the limits",
};
const PROVIDERS = [claudeLike, codexLike, agyLike, opencodeSpend];

const prefs = (over = {}) => ({
    hiddenProviders: [],
    hiddenWindows: [],
    shownWindows: [],
    showBars: true,
    showResetTime: false,
    ...over,
});

const session = (percent, resetsAt = NOW + 2 * HOUR) =>
    makeWindow({id: 'session', long: '5-hour', percent, resetsAt, durationSec: 5 * HOUR});
const weekly = percent =>
    makeWindow({
        id: 'weekly_all',
        long: 'Weekly',
        percent,
        resetsAt: NOW + 3 * 24 * HOUR,
        durationSec: WEEK,
    });
const monthly = percent =>
    makeWindow({
        id: 'monthly',
        long: 'Monthly',
        percent,
        resetsAt: NOW + 20 * 24 * HOUR,
        durationSec: null,
        offBarByDefault: true,
    });
const scoped = percent =>
    makeWindow({
        id: 'weekly_scoped:Opus',
        long: 'Weekly · Opus',
        percent,
        resetsAt: NOW + 4 * 24 * HOUR,
        durationSec: WEEK,
        offBarByDefault: true,
    });

const good = (windows, observedAt = NOW) => ({
    report: okReport(observedAt, windows, 'pro'),
    lastGood: okReport(observedAt, windows, 'pro'),
    installed: true,
});

test('barLimits: the limits turned on, shortest window first; a window without length goes last', () => {
    const on = prefs({shownWindows: ['claude|monthly']});
    const ids = barLimits(on, 'claude', [monthly(90), weekly(60), session(24)]).map(w => w.id);
    assertEqual(ids, ['session', 'weekly_all', 'monthly']);
});

test('bar: one mini bar and one percentage per enabled limit, in window order', () => {
    const [entry] = barEntries(PROVIDERS, {claude: good([weekly(60), session(24)])}, prefs(), NOW);
    assertEqual(
        entry.limits.map(l => l.text),
        ['24%', '60%'],
    );
    assertEqual(
        entry.limits.map(l => l.fill),
        [0.24, 0.6],
    );
    assertEqual([entry.stale], [false]);
    assertTrue(entry.accessibleName.startsWith('Claude: 5-hour: 24%, Weekly: 60%'), entry.accessibleName);
});

test('bar: two limits in the same bar each take the color of their own level', () => {
    const [entry] = barEntries([claudeLike], {claude: good([session(75), weekly(95)])}, prefs(), NOW);
    assertEqual(
        entry.limits.map(l => l.level),
        ['warn', 'hot'],
    );
});

test('bar levels: warn from 70 %, hot from 90 %', () => {
    const level = pct => barEntries([claudeLike], {claude: good([session(pct)])}, prefs(), NOW)[0].limits[0].level;
    assertEqual([level(69), level(70), level(90)], ['ok', 'warn', 'hot']);
});

test('bar: at most three limits per provider, even if more are turned on', () => {
    const states = {claude: good([session(10), weekly(20), monthly(30), scoped(40)])};
    const on = prefs({shownWindows: ['claude|monthly', 'claude|weekly_scoped:Opus']});
    const [entry] = barEntries([claudeLike], states, on, NOW);
    assertEqual(entry.limits.length, MAX_BAR_LIMITS);
    assertEqual(MAX_BAR_LIMITS, 3);
});

test('bar: the reset time belongs to the first limit shown, and is added only when enabled', () => {
    const states = {claude: good([weekly(60), session(24)])};
    const [on] = barEntries([claudeLike], states, prefs({showResetTime: true}), NOW);
    assertEqual(
        on.limits.map(l => l.text),
        ['24% · 2 h 0 min', '60%'],
    );
    const [off] = barEntries([claudeLike], states, prefs(), NOW);
    assertEqual(
        off.limits.map(l => l.text),
        ['24%', '60%'],
    );
});

test('bar: a hidden limit leaves the bar and stays in the menu', () => {
    const states = {claude: good([session(24), weekly(60)])};
    const p = prefs({hiddenWindows: ['claude|weekly_all']});
    const [entry] = barEntries([claudeLike], states, p, NOW);
    assertEqual(
        entry.limits.map(l => l.text),
        ['24%'],
    );
    assertEqual(menuGroups([claudeLike], states, p, NOW)[0].rows.length, 2);
});

test('bar: a provider with no enabled limits is absent from the bar but present in the menu', () => {
    const states = {claude: good([session(24), weekly(60)])};
    const p = prefs({hiddenWindows: ['claude|session', 'claude|weekly_all']});
    assertEqual(barEntries([claudeLike], states, p, NOW), []);
    assertEqual(menuGroups([claudeLike], states, p, NOW)[0].name, 'Claude');
});

test('bar: limits off by default need an explicit opt-in', () => {
    const third = makeWindow({
        id: '3p-5h',
        long: '5-hour · others',
        percent: 95,
        resetsAt: NOW + HOUR,
        durationSec: 5 * HOUR,
        offBarByDefault: true,
    });
    const states = {agy: good([session(10), third])};
    assertEqual(
        barEntries([agyLike], states, prefs(), NOW)[0].limits.map(l => l.text),
        ['10%'],
    );
    const optIn = prefs({shownWindows: ['agy|3p-5h']});
    assertEqual(
        barEntries([agyLike], states, optIn, NOW)[0].limits.map(l => l.text),
        ['10%', '95%'],
    );
});

test('bar: an expired limit shows a dash and no fill', () => {
    const past = makeWindow({
        id: 'session',
        long: '5-hour',
        percent: 99,
        resetsAt: NOW - 10,
        durationSec: 5 * HOUR,
    });
    const [entry] = barEntries([claudeLike], {claude: good([past])}, prefs(), NOW);
    assertEqual([entry.limits[0].text, entry.limits[0].fill], ['—', 0]);
});

test('a turned-off provider leaves the top bar, the menu and the reads', () => {
    const states = {claude: good([session(24)])};
    const off = prefs({hiddenProviders: ['claude']});
    assertEqual(barEntries([claudeLike], states, off, NOW), []);
    assertEqual(menuGroups([claudeLike], states, off, NOW), []);
    assertEqual(
        enabledProviders(PROVIDERS, off).map(p => p.id),
        ['codex', 'agy', 'opencode'],
    );
});

test('a provider that fails and never had a good reading is not in the bar, its error is in the menu', () => {
    const failing = {
        report: errorReport('Your subscription is not active'),
        lastGood: null,
        installed: true,
    };
    assertEqual(barEntries([codexLike], {codex: failing}, prefs(), NOW), []);
    const [group] = menuGroups([codexLike], {codex: failing}, prefs(), NOW);
    assertEqual([group.status[0].failed, group.status[0].text], [true, 'Your subscription is not active']);
});

test('a failed refresh keeps the last good reading, marked old, with the error in the menu', () => {
    const prev = good([session(40)], NOW - 600);
    const states = {claude: nextState(prev, errorReport('timeout'), true)};
    const [entry] = barEntries([claudeLike], states, prefs(), NOW);
    assertEqual([entry.limits[0].text, entry.stale], ['! 40%', true]);
    const [group] = menuGroups([claudeLike], states, prefs(), NOW);
    assertEqual([group.status[0].text, group.status[0].lastGoodText], ['timeout', 'Last reading 10 min ago']);
});

test('an old bar entry carries a text mark and says so for assistive tech', () => {
    const fresh = barEntries([claudeLike], {claude: good([session(24)])}, prefs(), NOW)[0];
    assertEqual([fresh.stale, fresh.limits[0].text], [false, '24%']);
    const old = barEntries([claudeLike], {claude: good([session(24)], NOW - 3600)}, prefs(), NOW)[0];
    assertEqual([old.stale, old.limits[0].text], [true, '! 24%']);
    assertTrue(old.accessibleName.endsWith('Old or failed reading.'), old.accessibleName);
});

test('a provider that is not installed appears nowhere', () => {
    const states = {claude: {report: null, lastGood: null, installed: false}};
    assertEqual(barEntries([claudeLike], states, prefs(), NOW), []);
    assertEqual(menuGroups([claudeLike], states, prefs(), NOW), []);
});

test('a provider with no state yet shows "Loading…" in the menu and nothing in the bar', () => {
    assertEqual(barEntries([claudeLike], {}, prefs(), NOW), []);
    const [group] = menuGroups([claudeLike], {}, prefs(), NOW);
    assertEqual(group.status[0].text, 'Loading…');
});

test('menu rows: percent, reset and only the pace warning when usage runs ahead of time', () => {
    const [group] = menuGroups([claudeLike], {claude: good([session(24)])}, prefs(), NOW);
    assertEqual(group.plan, 'Pro');
    const [row] = group.rows;
    assertEqual([row.label, row.percentText, row.level], ['5-hour', '24%', 'ok']);
    assertEqual(row.detail, 'Resets in 2 h 0 min');
});

test('pace: ahead of the time that has passed gets the warning; on pace or behind gets nothing', () => {
    // 5 h window with 2 h left: 60 % of the time has passed.
    const detailOf = pct => menuGroups([claudeLike], {claude: good([session(pct)])}, prefs(), NOW)[0].rows[0].detail;
    assertEqual(detailOf(90), 'Resets in 2 h 0 min · Using it up faster than the time passes');
    assertEqual(detailOf(70), 'Resets in 2 h 0 min');
    assertEqual(detailOf(20), 'Resets in 2 h 0 min');
});

test('menu: the expired reset and the pace line are never shown together', () => {
    const past = makeWindow({
        id: 'session',
        long: '5-hour',
        percent: 99,
        resetsAt: NOW - 10,
        durationSec: 5 * HOUR,
    });
    const [row] = menuGroups([claudeLike], {claude: good([past])}, prefs(), NOW)[0].rows;
    assertEqual(row.detail, 'Reset passed, waiting for a new reading');
});

test('OpenCode is one provider: its Go limits come first and the tokens follow, with no status line while fresh', () => {
    const states = {
        'opencode-go': good([session(30)]),
        opencode: {
            report: {...okReport(NOW, []), spend: {today: 1500, week: 2000000}},
            lastGood: null,
            installed: true,
        },
    };
    const groups = menuGroups([opencodeGo, opencodeSpend], states, prefs(), NOW);
    assertEqual(groups.length, 1);
    assertEqual([groups[0].name, groups[0].providerId], ['OpenCode', 'opencode']);
    assertEqual(groups[0].status, []);
    assertEqual(groups[0].rows.length, 1);
    assertEqual(groups[0].spend, {today: '2k', week: '2M'});
    const bar = barEntries([opencodeGo, opencodeSpend], states, prefs(), NOW);
    assertEqual(
        bar.map(e => e.limits.map(l => l.text)),
        [['30%']],
    );
});

test('OpenCode without Go (not installed): the tokens only, with no error line', () => {
    const states = {
        'opencode-go': {report: null, lastGood: null, installed: false},
        opencode: {
            report: {...okReport(NOW, []), spend: {today: 0, week: 0}},
            lastGood: null,
            installed: true,
        },
    };
    const [group] = menuGroups([opencodeGo, opencodeSpend], states, prefs(), NOW);
    assertEqual(group.status, []);
    assertEqual(group.idle, true);
    assertEqual(barEntries([opencodeGo, opencodeSpend], states, prefs(), NOW), []);
});

const spendGood = (observedAt = NOW) => ({
    report: {...okReport(observedAt, []), spend: {today: 5, week: 10}},
    lastGood: null,
    installed: true,
});
const failed = message => ({report: errorReport(message), lastGood: null, installed: true});
const openCodeGroup = states => menuGroups([opencodeGo, opencodeSpend], states, prefs(), NOW)[0];
const lines = group => group.status.map(s => [s.text, s.failed, s.lastGoodText]);

test('OpenCode: a failed limits read says the limits failed, and the tokens still show', () => {
    const group = openCodeGroup({'opencode-go': failed('timeout'), opencode: spendGood()});
    assertEqual(lines(group), [["Couldn't read the limits", true, null]]);
    assertEqual(group.spend, {today: '5', week: '10'});
});

test('OpenCode: a failed tokens read says the tokens failed, and the limits still show', () => {
    const group = openCodeGroup({'opencode-go': good([session(30)]), opencode: failed('boom')});
    assertEqual(lines(group), [["Couldn't read the tokens", true, null]]);
    assertEqual(group.rows.length, 1);
});

test('OpenCode: both reads failing give one short line each; a failed one keeps its last reading', () => {
    const limits = nextState(good([session(30)], NOW - 600), errorReport('x'), true);
    const group = openCodeGroup({'opencode-go': limits, opencode: failed('y')});
    assertEqual(lines(group), [
        ["Couldn't read the limits", true, 'Last reading 10 min ago'],
        ["Couldn't read the tokens", true, null],
    ]);
});

test('OpenCode alone (Go not installed) keeps the error its source gave', () => {
    const states = {
        'opencode-go': {report: null, lastGood: null, installed: false},
        opencode: failed('No stats from OpenCode'),
    };
    assertEqual(lines(openCodeGroup(states)), [['No stats from OpenCode', true, null]]);
});

test('OpenCode: loading and old readings are said once for both sources', () => {
    assertEqual(lines(openCodeGroup({})), [['Loading…', false, null]]);
    const old = openCodeGroup({'opencode-go': good([session(30)], NOW - 3600), opencode: spendGood(NOW - 7200)});
    assertEqual(lines(old), [['Last reading 2 h ago', false, null]]);
});

test('status: nothing for a fresh reading, "Last reading" for an old one', () => {
    const of = observedAt =>
        menuGroups([claudeLike], {claude: good([session(24)], observedAt)}, prefs(), NOW)[0].status;
    assertEqual(of(NOW - 60), []);
    assertEqual(
        of(NOW - 1200).map(s => [s.text, s.stale]),
        [['Last reading 20 min ago', true]],
    );
});

test('menu: one "updated" line, from the most recent good reading of the providers shown', () => {
    const states = {
        claude: good([session(24)], NOW - 7200),
        codex: nextState(good([session(10)], NOW - 120), errorReport('x'), true),
        agy: {report: null, lastGood: null, installed: false},
    };
    const groups = menuGroups([claudeLike, codexLike, agyLike], states, prefs(), NOW);
    assertEqual(updatedText(groups, NOW), 'updated 2 min ago');
    const hidden = menuGroups([claudeLike, codexLike], states, prefs({hiddenProviders: ['codex']}), NOW);
    assertEqual(updatedText(hidden, NOW), 'updated 2 h ago');
    assertEqual(updatedText(groups, NOW + 600), 'updated 12 min ago');
    assertEqual(updatedText(menuGroups([claudeLike], {}, prefs(), NOW), NOW), null);
});

test('menu: the tokens read counts for the "updated" line', () => {
    const states = {'opencode-go': good([session(30)], NOW - 600), opencode: spendGood(NOW - 180)};
    assertEqual(updatedText(menuGroups([opencodeGo, opencodeSpend], states, prefs(), NOW), NOW), 'updated 3 min ago');
});

test('OpenCode: turning the provider off hides both sources', () => {
    const states = {'opencode-go': good([session(30)])};
    assertEqual(menuGroups([opencodeGo, opencodeSpend], states, prefs({hiddenProviders: ['opencode']}), NOW), []);
});

test('Antigravity: a normal 15 min cadence is not old; a missed read is', () => {
    const agy = REAL_PROVIDERS.find(p => p.id === 'agy');
    const at = age => {
        const states = {agy: good([session(10)], NOW - age * 60)};
        const [entry] = barEntries([agy], states, prefs(), NOW);
        const [group] = menuGroups([agy], states, prefs(), NOW);
        return [entry.stale, group.dimRows, group.status.length];
    };
    for (const minutes of [15, 16, 17, 20]) assertEqual(at(minutes), [false, false, 0], `${minutes} min`);
    assertEqual(at(21), [true, true, 1]);
    assertEqual(at(31), [true, true, 1]);
});

test('the other providers are still old after 15 min', () => {
    const [entry] = barEntries([claudeLike], {claude: good([session(10)], NOW - 16 * 60)}, prefs(), NOW);
    assertEqual(entry.stale, true);
});

test('every provider has a logo file in icons/, and no logo has scripts or external references', () => {
    const repo = Gio.File.new_for_uri(import.meta.url)
        .get_parent()
        .get_parent()
        .get_path();
    for (const p of REAL_PROVIDERS) {
        const path = `${repo}/icons/${p.icon}`;
        assertTrue(Gio.File.new_for_path(path).query_exists(null), `icon for ${p.id}`);
        const [, bytes] = Gio.File.new_for_path(path).load_contents(null);
        const text = new TextDecoder().decode(bytes);
        assertEqual(/<script|<image|href|url\(|on[a-z]+=|<style/i.test(text), false, `${p.id} svg is plain`);
    }
});

// St recolors only the fill of a symbolic icon (st-icon-theme.c). A stroke or an unfilled path
// would render as a blob or a broken shape, so the monograms must be filled outlines.
test('icons are filled shapes only: no stroke and no fill="none", so St can recolor them', () => {
    const repo = Gio.File.new_for_uri(import.meta.url)
        .get_parent()
        .get_parent()
        .get_path();
    const dir = Gio.File.new_for_path(`${repo}/icons`);
    const files = [];
    const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    let info;
    while ((info = en.next_file(null)) !== null) files.push(info.get_name());
    assertTrue(files.length >= 5, 'every icon file is present');
    for (const name of files) {
        const [, bytes] = dir.get_child(name).load_contents(null);
        const text = new TextDecoder().decode(bytes);
        assertEqual(
            /\bstroke\b|fill="none"|fill='none'/i.test(text),
            false,
            `${name} has no stroke and no fill="none"`,
        );
    }
});

test('a turned-off provider is not read; turning it back on starts its read at once', () => {
    const before = enabledProviders(PROVIDERS, prefs({hiddenProviders: ['codex']}));
    const after = enabledProviders(PROVIDERS, prefs());
    const run = createRun({}, null);
    const due = dueReads(run, before, NOW).map(p => p.id);
    assertEqual(due.includes('codex'), false, 'no read while it is off');
    assertEqual(
        newlyEnabled(
            before.map(p => p.id),
            after,
        ).map(p => p.id),
        ['codex'],
    );
    assertTrue(beginRead(run, codexLike, NOW) !== null, 'a forced read starts when it is turned on');
    finishRead(run, codexLike, {report: null, lastGood: null, installed: false});
});
