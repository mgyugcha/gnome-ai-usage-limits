// Adapted from herdr-usage-limits (MIT, Anton Nozikov), providers/claude.js @ cfa2583.
// Differs from upstream: single Claude account (no per-config-dir accounts).
import {makeWindow, okReport, errorReport, toEpoch, jsonLines} from '../lib/report.js';
import {oneLine} from '../lib/message.js';
import {_} from '../lib/i18n.js';
import {offBarByDefaultFor} from '../lib/limit-rules.js';
import {labelOf} from '../lib/labels.js';

const HOUR = 3600;
const WEEK = 7 * 24 * HOUR;

function scopeName(scope) {
    return scope?.model?.display_name || scope?.surface || null;
}

function claudeWindow(id, percent, resetsAt, durationSec, name) {
    return makeWindow({
        id,
        long: labelOf('claude', {id}) ?? name,
        percent,
        resetsAt: toEpoch(resetsAt),
        durationSec,
        offBarByDefault: offBarByDefaultFor('claude', {id}),
    });
}

function windowFromLimit(l) {
    const kind = String(l.kind ?? 'limit');
    const scope = scopeName(l.scope);
    const id = kind === 'session' || kind === 'weekly_all' || !scope ? kind : `${kind}:${scope}`;
    let durationSec = null;
    if (id === 'session') durationSec = 5 * HOUR;
    else if (id === 'weekly_all' || id.startsWith('weekly_scoped:')) durationSec = WEEK;
    return claudeWindow(id, l.percent, l.resets_at, durationSec, scope ?? kind.replace(/_/g, ' '));
}

function legacyWindows(rl) {
    const out = [];
    const {five_hour: session, seven_day: week} = rl;
    if (session?.utilization != null)
        out.push(claudeWindow('session', session.utilization, session.resets_at, 5 * HOUR));
    if (week?.utilization != null) out.push(claudeWindow('weekly_all', week.utilization, week.resets_at, WEEK));
    const scoped = Array.isArray(rl.model_scoped) ? rl.model_scoped : [];
    for (const m of scoped.filter(s => s?.display_name && s.utilization != null))
        out.push(claudeWindow(`weekly_scoped:${m.display_name}`, m.utilization, m.resets_at, WEEK));
    return out;
}

export function parse(text, now) {
    const msg = jsonLines(text).find(m => m.type === 'control_response');
    if (!msg) return errorReport(_('No reply from the claude CLI'));
    const res = msg.response ?? {};
    if (res.subtype !== 'success') return errorReport(oneLine(res.error, _('claude CLI could not read usage')));
    const body = res.response ?? {};
    const rl = body.rate_limits ?? {};
    const windows = Array.isArray(rl.limits)
        ? rl.limits.filter(l => l && l.percent != null).map(windowFromLimit)
        : legacyWindows(rl);
    if (windows.length === 0) return errorReport(_('No subscription limits'));
    return okReport(now, windows, body.subscription_type ?? null);
}

export default {
    id: 'claude',
    name: 'Claude',
    icon: 'claude-symbolic.svg',
    helper: 'helpers/claude-usage.sh',
    parse,
};
