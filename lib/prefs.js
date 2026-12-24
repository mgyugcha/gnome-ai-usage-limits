import {labelOf} from './labels.js';
import {isMenuOnly, offBarByDefaultFor} from './limit-rules.js';

// Plain-data view of the GSettings keys, shared by the extension and the preferences window.
export const windowKey = (providerId, windowId) => `${providerId}|${windowId}`;

// More would change the panel height.
export const MAX_BAR_LIMITS = 3;

export function readPrefs(settings) {
    return {
        hiddenProviders: settings.get_strv('hidden-providers'),
        hiddenWindows: settings.get_strv('hidden-windows'),
        shownWindows: settings.get_strv('shown-windows'),
        showBars: settings.get_boolean('show-bars'),
        showResetTime: settings.get_boolean('show-reset-time'),
    };
}

// OpenCode and OpenCode Go are one provider for the user.
export const userIdOf = p => p.userId ?? p.id;
export const userNameOf = p => p.userName ?? p.name;

export const isProviderEnabled = (prefs, userId) => !prefs.hiddenProviders.includes(userId);

export const enabledProviders = (providers, prefs) => providers.filter(p => isProviderEnabled(prefs, userIdOf(p)));

export const newlyEnabled = (before, enabled) => enabled.filter(p => !before.includes(p.id));

export function withProviderEnabled(hidden, userId, enabled) {
    const rest = hidden.filter(x => x !== userId);
    return enabled ? rest : [...rest, userId];
}

export function isWindowOnBar(prefs, providerId, w) {
    if (isMenuOnly(providerId, w.id)) return false;
    const key = windowKey(providerId, w.id);
    return w.offBarByDefault === true ? prefs.shownWindows.includes(key) : !prefs.hiddenWindows.includes(key);
}

export function canTurnOnLimit(prefs, providerId, known, windowId) {
    const target = known.find(w => w.id === windowId);
    if (target && isWindowOnBar(prefs, providerId, target)) return true;
    return known.filter(w => isWindowOnBar(prefs, providerId, w)).length < MAX_BAR_LIMITS;
}

export function withItem(list, item, present) {
    const rest = list.filter(x => x !== item);
    return present ? [...rest, item] : rest;
}

// The limits preferences list, from the known-windows entries [provider, id, label, offBar].
// The saved label and offBar are fallbacks: a turned-off provider may have no reading to supply a
// Codex length, and then neither can be worked out from the id.
export function knownLimits(known, restoredStates) {
    return known
        .filter(([providerId, id]) => !isMenuOnly(providerId, id))
        .map(([providerId, id, savedLabel, savedOffBar]) => {
            const saved = (restoredStates[providerId]?.lastGood?.windows ?? []).find(w => w.id === id);
            const win = saved ?? {id, durationSec: null};
            const lengthUnknown = providerId === 'codex' && id.startsWith('codex:') && win.durationSec == null;
            return {
                providerId,
                id,
                label: saved?.long ?? labelOf(providerId, win) ?? savedLabel,
                offBarByDefault: lengthUnknown ? savedOffBar === true : offBarByDefaultFor(providerId, win),
            };
        });
}

export function limitTitle(providers, providerId, label) {
    const provider = providers.find(p => p.id === providerId) ?? {id: providerId, name: providerId};
    return `${userNameOf(provider)} · ${label}`;
}

export function limitRowWrite(item, prefs, wanted) {
    const key = windowKey(item.providerId, item.id);
    if (item.offBarByDefault) return {setting: 'shown-windows', value: withItem(prefs.shownWindows, key, wanted)};
    return {setting: 'hidden-windows', value: withItem(prefs.hiddenWindows, key, !wanted)};
}
