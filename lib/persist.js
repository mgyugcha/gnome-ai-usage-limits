// What survives a disable/enable (or a lock): normalized readings only, with their
// real observation time. Raw CLI output and credentials are never stored here.
import {shownReading} from './model.js';
import {labelOf} from './labels.js';
import {offBarByDefaultFor} from './limit-rules.js';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const orNull = v => (v === undefined ? null : v);

// The top-bar default is not saved: it is decided again from the code when the window is restored.
function windowRecord(w) {
    return {
        id: w.id,
        long: w.long,
        percent: w.percent,
        resetsAt: orNull(w.resetsAt),
        durationSec: orNull(w.durationSec),
    };
}

function restoredWindow(providerId, w) {
    const win = windowRecord(w);
    return {
        ...win,
        long: labelOf(providerId, win) ?? win.long,
        offBarByDefault: offBarByDefaultFor(providerId, win),
    };
}

function validWindow(w) {
    return (
        isObj(w) &&
        typeof w.id === 'string' &&
        typeof w.long === 'string' &&
        isNum(w.percent) &&
        (w.resetsAt == null || isNum(w.resetsAt)) &&
        (w.durationSec == null || isNum(w.durationSec))
    );
}

export function serializeReadings(states, providers) {
    const out = {};
    for (const p of providers) {
        const r = shownReading(states[p.id]);
        const state = states[p.id];
        if (!r || state.installed === false) continue;
        // Kept so that a failed read is tried again at once after the next enable().
        const failed = state.report ? state.report.status !== 'ok' : state.failed === true;
        out[p.id] = {
            ...(failed ? {failed} : {}),
            plan: r.plan ?? null,
            observedAt: r.observedAt,
            windows: r.windows.map(windowRecord),
            spend: r.spend ? {today: r.spend.today, week: r.spend.week} : null,
        };
    }
    return JSON.stringify(out);
}

// Restored readings are "last good" only: report is null until the first read of this cycle.
export function restoreReadings(json, providers) {
    let data;
    try {
        data = JSON.parse(json);
    } catch {
        return {};
    }
    if (!isObj(data)) return {};
    const states = {};
    for (const p of providers) {
        const r = data[p.id];
        if (!isObj(r) || !isNum(r.observedAt) || !Array.isArray(r.windows)) continue;
        const windows = r.windows.filter(validWindow).map(w => restoredWindow(p.id, w));
        const spend =
            isObj(r.spend) && isNum(r.spend.today) && isNum(r.spend.week)
                ? {today: r.spend.today, week: r.spend.week}
                : null;
        if (windows.length === 0 && !spend) continue;
        states[p.id] = {
            report: null,
            lastGood: {
                status: 'ok',
                message: null,
                plan: typeof r.plan === 'string' ? r.plan : null,
                observedAt: r.observedAt,
                windows,
                spend,
            },
            installed: true,
            ...(r.failed === true ? {failed: true} : {}),
        };
    }
    return states;
}

// known-windows is rewritten per provider: a provider with a reading now replaces its
// entries; the others keep what was saved for them (a failing provider keeps its limits).
export function mergeKnownWindows(stored, states, providers) {
    const fresh = {};
    for (const p of providers) {
        if (p.kind === 'spend') continue;
        const windows = shownReading(states[p.id])?.windows ?? [];
        if (windows.length > 0) fresh[p.id] = windows.map(w => [p.id, w.id, w.long, w.offBarByDefault === true]);
    }
    return providers.flatMap(p => fresh[p.id] ?? stored.filter(([id]) => id === p.id));
}
