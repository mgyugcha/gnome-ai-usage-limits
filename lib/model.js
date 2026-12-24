// View models for the top bar and the menu. Pure data: no St/Gtk here.
import {_, fmt} from './i18n.js';
import {level, pace, timeLeft, tokens, ago} from './format.js';
import {MAX_BAR_LIMITS, isProviderEnabled, isWindowOnBar, userIdOf, userNameOf} from './prefs.js';
import {oneLine} from './message.js';
import {everyOf} from './run.js';

const STALE_AFTER_S = 15 * 60;
// Covers the 60 s tick plus the read itself, with room to spare.
const STALE_MARGIN_S = 5 * 60;
const NO_READING = '—';
const OLD_MARK = '! ';

const isSpend = p => p.kind === 'spend';
const passed = (w, now) => w.resetsAt != null && w.resetsAt <= now;
const staleAfter = p => Math.max(STALE_AFTER_S, everyOf(p) + STALE_MARGIN_S);
const isStale = (p, reading, now) => now - reading.observedAt > staleAfter(p);
const fillOf = percent => Math.min(1, Math.max(0, percent / 100));
const lengthOf = w => w.durationSec ?? Infinity;

export const shownReading = st => (st?.report?.status === 'ok' ? st.report : (st?.lastGood ?? null));

// Shortest window first; one without a length goes last.
export function barLimits(prefs, providerId, windows) {
    const byLength = (x, y) => (lengthOf(x) > lengthOf(y)) - (lengthOf(x) < lengthOf(y));
    return windows.filter(w => isWindowOnBar(prefs, providerId, w)).sort(byLength);
}

const limitText = (w, now) => (passed(w, now) ? NO_READING : `${w.percent}%`);

function barLimit(w, now) {
    const expired = passed(w, now);
    return {
        fill: expired ? 0 : fillOf(w.percent),
        level: expired ? 'ok' : level(w.percent),
        text: limitText(w, now),
    };
}

function barEntry(p, st, prefs, now) {
    if (isSpend(p) || !st || st.installed === false || !isProviderEnabled(prefs, userIdOf(p))) return null;
    const reading = shownReading(st);
    const shown = barLimits(prefs, p.id, reading?.windows ?? []).slice(0, MAX_BAR_LIMITS);
    if (shown.length === 0) return null;
    const stale = st.report?.status !== 'ok' || isStale(p, reading, now);
    const limits = shown.map(w => barLimit(w, now));
    const first = shown[0];
    if (prefs.showResetTime && !passed(first, now) && first.resetsAt != null)
        limits[0].text += ` · ${timeLeft(first.resetsAt - now)}`;
    if (stale) limits[0].text = OLD_MARK + limits[0].text;
    const described = shown
        .map(w => fmt(_('{limit}: {percent}'), {limit: w.long, percent: limitText(w, now)}))
        .join(', ');
    return {
        iconFile: p.icon,
        limits,
        stale,
        accessibleName: stale
            ? fmt(_('{name}: {limits}. Old or failed reading.'), {name: userNameOf(p), limits: described})
            : fmt(_('{name}: {limits}'), {name: userNameOf(p), limits: described}),
    };
}

// Providers that never had a good reading produce no entry: their error lives in the menu only.
export function barEntries(providers, states, prefs, now) {
    return providers.map(p => barEntry(p, states[p.id], prefs, now)).filter(Boolean);
}

function windowRow(w, now, showBars) {
    const expired = passed(w, now);
    const p = expired ? null : pace(w, now);
    const resetText = expired
        ? _('Reset passed, waiting for a new reading')
        : w.resetsAt != null
          ? fmt(_('Resets in {time}'), {time: timeLeft(w.resetsAt - now)})
          : null;
    const ahead = p?.ahead ? _('Using it up faster than the time passes') : null;
    return {
        label: w.long,
        percentText: limitText(w, now),
        level: expired ? 'ok' : level(w.percent),
        fill: expired ? 0 : fillOf(w.percent),
        tick: p?.elapsed ?? null,
        showBar: showBars,
        detail: [resetText, ahead].filter(Boolean).join(' · ') || null,
    };
}

const lastReadingText = (reading, now) => fmt(_('Last reading {ago}'), {ago: ago(reading.observedAt, now)});

// Null for a fresh reading.
function statusOf(p, report, reading, now) {
    if (!report) {
        return {
            kind: 'loading',
            text: _('Loading…'),
            failed: false,
            stale: reading != null && isStale(p, reading, now),
            lastGoodText: reading ? lastReadingText(reading, now) : null,
        };
    }
    if (report.status === 'ok')
        return isStale(p, report, now)
            ? {kind: 'old', text: lastReadingText(report, now), failed: false, stale: true, lastGoodText: null}
            : null;
    // An error is never dimmed: it is the news. The last good reading below it is.
    return {
        kind: 'error',
        text: oneLine(report.message, _("Couldn't read usage")),
        failed: true,
        stale: false,
        lastGoodText: reading ? lastReadingText(reading, now) : null,
    };
}

// With two sources, "loading" and "old reading" are said once, for the oldest one, and an error
// says which reading failed rather than repeating the source's own text.
function groupStatus(parts) {
    const joined = parts.length > 1;
    const shown = new Map();
    const oldestFirst = [...parts].sort((a, b) => (a.observedAt ?? Infinity) - (b.observedAt ?? Infinity));
    for (const {status, failedText} of oldestFirst) {
        if (!status) continue;
        const {kind, ...line} = status;
        if (status.failed && joined && failedText) line.text = failedText;
        const key = status.failed ? line.text : kind;
        if (!shown.has(key)) shown.set(key, line);
    }
    return [...shown.values()].sort((a, b) => b.failed - a.failed);
}

function partOf(p, st, now, showBars) {
    if (st?.installed === false) return null;
    const report = st?.report ?? null;
    const reading = shownReading(st);
    const kind = isSpend(p) ? 'spend' : 'limits';
    const part = {
        kind,
        failedText: p.failedText ? p.failedText() : null,
        observedAt: reading?.observedAt ?? null,
        iconFile: p.icon,
        plan: reading?.plan ? reading.plan.charAt(0).toUpperCase() + reading.plan.slice(1) : null,
        status: statusOf(p, report, reading, now),
        dimRows: !(report?.status === 'ok' && !isStale(p, report, now)),
        rows: [],
        spend: null,
        idle: false,
    };
    if (kind === 'spend') {
        if (reading?.spend) {
            part.spend = {today: tokens(reading.spend.today), week: tokens(reading.spend.week)};
            part.idle = reading.spend.week === 0;
        }
    } else {
        part.rows = (reading?.windows ?? []).map(w => windowRow(w, now, showBars));
    }
    return part;
}

// OpenCode has two sources: its Go limits and its token totals.
function groupOf(providerId, name, parts) {
    const limits = parts.find(x => x.kind === 'limits') ?? null;
    const spend = parts.find(x => x.kind === 'spend') ?? null;
    const readings = parts.map(x => x.observedAt).filter(at => at != null);
    return {
        providerId,
        name,
        iconFile: (limits ?? parts[0]).iconFile,
        plan: limits?.plan ?? null,
        status: groupStatus(parts),
        observedAt: readings.length ? Math.max(...readings) : null,
        rows: limits?.rows ?? [],
        dimRows: limits?.dimRows ?? false,
        spend: spend?.spend ?? null,
        idle: spend?.idle ?? false,
    };
}

export function menuGroups(providers, states, prefs, now) {
    const byUser = new Map();
    for (const p of providers) byUser.set(userIdOf(p), [...(byUser.get(userIdOf(p)) ?? []), p]);
    const groups = [];
    for (const [userId, members] of byUser) {
        if (!isProviderEnabled(prefs, userId)) continue;
        const parts = members.map(p => ({p, part: partOf(p, states[p.id], now, prefs.showBars)})).filter(x => x.part);
        if (parts.length === 0) continue;
        groups.push(
            groupOf(
                userId,
                userNameOf(members[0]),
                parts.map(x => x.part),
            ),
        );
    }
    return groups;
}

export function updatedText(groups, now) {
    const readings = groups.map(g => g.observedAt).filter(at => at != null);
    return readings.length ? fmt(_('updated {ago}'), {ago: ago(Math.max(...readings), now)}) : null;
}

// Main.getStyleVariant() can also be "", which means the default (dark) stylesheet.
export const themeOf = variant => (variant === 'light' ? 'light' : 'dark');
