// Adapted from herdr-usage-limits (MIT, Anton Nozikov), lib/report.js @ cfa2583.
// Differs from upstream: only the fields this extension reads, and one kind of error report.
export function makeWindow({id, long, percent, resetsAt = null, durationSec = null, offBarByDefault = false}) {
    return {
        id,
        long,
        percent: Math.round(Number(percent)),
        resetsAt: resetsAt == null ? null : Math.floor(Number(resetsAt)),
        durationSec,
        ...(offBarByDefault ? {offBarByDefault: true} : {}),
    };
}

export function okReport(now, windows, plan = null) {
    return {status: 'ok', message: null, plan, observedAt: now, windows};
}

export function spendReport(now, today, week) {
    return {status: 'ok', message: null, plan: null, observedAt: now, windows: [], spend: {today, week}};
}

export function errorReport(message) {
    return {status: 'error', message, plan: null, windows: []};
}

export function toEpoch(value) {
    if (value == null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? Math.floor(value) : null;
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

export function jsonLines(text) {
    const out = [];
    for (const line of String(text ?? '').split('\n')) {
        const s = line.trim();
        if (!s.startsWith('{')) continue;
        try {
            out.push(JSON.parse(s));
        } catch {
            // CLIs can mix other output that starts with a brace.
        }
    }
    return out;
}
