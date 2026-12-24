// The one source of limit labels. They are built from the id (and, for Codex, the length), so a
// label saved in another language follows the current one. Null when the id does not carry the
// name (Codex limits of a model): the text already there is kept.
import {_, fmt} from './i18n.js';
import {THIRD_PARTY_GROUP, agyScopeOf, splitAgyKey} from './limit-rules.js';

const HOUR_S = 3600;
const FIVE_HOURS_S = 5 * HOUR_S;
const WEEK_S = 7 * 24 * HOUR_S;

export const AGY_SPAN_S = {'5h': FIVE_HOURS_S, weekly: WEEK_S};

export function lengthLabel(durationSec) {
    if (durationSec == null) return null;
    if (durationSec === FIVE_HOURS_S) return _('5-hour');
    if (durationSec === WEEK_S) return _('Weekly');
    const hours = Math.round(durationSec / HOUR_S);
    return hours < 1 ? null : fmt(_('{hours}-hour'), {hours});
}

export function labelOf(providerId, {id, durationSec}) {
    if (providerId === 'opencode-go') {
        if (id === 'session') return lengthLabel(FIVE_HOURS_S);
        if (id === 'weekly') return lengthLabel(WEEK_S);
        return id === 'monthly' ? _('Monthly') : null;
    }
    if (providerId === 'claude') {
        if (id === 'session') return lengthLabel(FIVE_HOURS_S);
        if (id === 'weekly_all') return lengthLabel(WEEK_S);
        if (!id.startsWith('weekly_scoped:')) return null;
        return fmt(_('Weekly · {scope}'), {scope: id.slice('weekly_scoped:'.length)});
    }
    // Only the default Codex limit ("codex:<slot>") has no name of its own.
    if (providerId === 'codex') return id.startsWith('codex:') ? lengthLabel(durationSec) : null;
    if (providerId === 'agy') {
        const {span} = splitAgyKey(id);
        const length = lengthLabel(AGY_SPAN_S[span]) ?? span;
        const scope = agyScopeOf(id);
        if (scope == null) return length;
        return `${length} · ${scope === THIRD_PARTY_GROUP ? _('others') : scope}`;
    }
    return null;
}
