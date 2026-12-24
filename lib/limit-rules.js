// Which limits stay off the top bar, decided from the id (and, for Codex, the length) because
// those are there for saved limits too.

export const THIRD_PARTY_GROUP = '3p';
const OWN_GROUP = 'gemini';

const WEEK_S = 7 * 24 * 3600;

// Antigravity ids are "<group>-<span>" ("3p-weekly"), or a bare span ("5h").
export function splitAgyKey(id) {
    const dash = id.indexOf('-');
    return dash < 0 ? {group: null, span: id} : {group: id.slice(0, dash), span: id.slice(dash + 1)};
}

export function agyScopeOf(id) {
    const {group} = splitAgyKey(id);
    return group && group !== OWN_GROUP ? group : null;
}

// Shown in the menu, never in the top bar.
export const isMenuOnly = (providerId, id) => providerId === 'opencode-go' && id === 'monthly';

export function offBarByDefaultFor(providerId, {id, durationSec = null}) {
    switch (providerId) {
        case 'claude':
            return id.startsWith('weekly_scoped:');
        // Off: limits of one model (their ids do not start with "codex:") and longer than a week.
        case 'codex':
            return !id.startsWith('codex:') || (durationSec ?? 0) > WEEK_S;
        case 'agy':
            return splitAgyKey(id).group === THIRD_PARTY_GROUP;
        default:
            return false;
    }
}
