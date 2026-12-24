// Adapted from herdr-usage-limits (MIT, Anton Nozikov), providers/codex.js @ cfa2583.
// Differs from upstream: no session-log snapshot fallback (see lib/fetch-state.js).
import {makeWindow, okReport, errorReport, toEpoch, jsonLines} from '../lib/report.js';
import {oneLine} from '../lib/message.js';
import {_} from '../lib/i18n.js';
import {offBarByDefaultFor} from '../lib/limit-rules.js';
import {lengthLabel} from '../lib/labels.js';

const DEFAULT_LIMIT = 'codex';
const RPC_REPLY_ID = 2;

function slotWindows(limitId, limitName, slots) {
    const prefix = limitId === 'codex' ? null : limitName || limitId;
    const out = [];
    for (const [slot, w] of slots) {
        if (!w || w.usedPercent == null) continue;
        const id = `${limitId}:${slot}`;
        const mins = Number(w.windowDurationMins) || null;
        const durationSec = mins ? mins * 60 : null;
        const length = lengthLabel(durationSec) ?? slot;
        out.push(
            makeWindow({
                id,
                long: prefix ? `${prefix} · ${length}` : length,
                percent: w.usedPercent,
                resetsAt: toEpoch(w.resetsAt),
                durationSec,
                offBarByDefault: offBarByDefaultFor('codex', {id, durationSec}),
            }),
        );
    }
    return out;
}

const defaultLimitFirst = (a, b) => Number(b === DEFAULT_LIMIT) - Number(a === DEFAULT_LIMIT);

function fromRpc(result, now) {
    const byId =
        result.rateLimitsByLimitId ??
        (result.rateLimits ? {[result.rateLimits.limitId ?? 'codex']: result.rateLimits} : {});
    const ids = Object.keys(byId).sort(defaultLimitFirst);
    const windows = ids.flatMap(id => {
        const r = byId[id];
        return slotWindows(id, r.limitName, [
            ['primary', r.primary],
            ['secondary', r.secondary],
        ]);
    });
    const plan = result.rateLimits?.planType ?? byId[ids[0]]?.planType ?? null;
    return windows.length ? okReport(now, windows, plan) : errorReport(_('No limits in Codex reply'));
}

export function parse(text, now) {
    for (const m of jsonLines(text)) {
        if (m.id === RPC_REPLY_ID && m.result) return fromRpc(m.result, now);
        if (m.id === RPC_REPLY_ID && m.error)
            return errorReport(oneLine(m.error.message, _('Codex returned an error')));
    }
    return errorReport(_("Codex didn't answer"));
}

export default {
    id: 'codex',
    name: 'Codex',
    icon: 'codex-symbolic.svg',
    helper: 'helpers/codex-limits.sh',
    parse,
};
