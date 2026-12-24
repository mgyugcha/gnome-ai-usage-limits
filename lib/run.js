// When each provider is read. A read belongs to the enable() cycle that started it: once the
// cycle is stopped, its late result is dropped and cannot touch the next cycle's state.
import {NEVER_FETCHED} from './fetch-state.js';

export const FETCH_EVERY_S = 5 * 60;
export const NOT_INSTALLED_FETCH_EVERY_S = 60 * 60;
export const REFRESH_COOLDOWN_S = 30;

export const everyOf = p => p.everyS ?? FETCH_EVERY_S;

export function dueProviders(providers, states, lastFetchAtS, nowS) {
    return providers.filter(p => {
        const every = states[p.id]?.installed === false ? NOT_INSTALLED_FETCH_EVERY_S : everyOf(p);
        return nowS - (lastFetchAtS[p.id] ?? 0) >= every;
    });
}

export const refreshCoolingDown = (lastManualAtS, nowS) =>
    lastManualAtS != null && nowS - lastManualAtS < REFRESH_COOLDOWN_S;

// A saved reading still within its provider's interval counts as the last read: it is shown as
// current and the provider waits for the rest of the interval. Without one, or after a failed read
// or a clock set back, the provider is read at once.
export function createRun(saved, cancellable, providers = [], nowS = 0) {
    const states = {...saved};
    const lastFetchAtS = {};
    for (const p of providers) {
        const state = saved[p.id];
        const at = state?.lastGood?.observedAt;
        if (at === undefined || state.failed || at > nowS || nowS - at >= everyOf(p)) continue;
        states[p.id] = {...state, report: state.lastGood};
        lastFetchAtS[p.id] = at;
    }
    return {alive: true, states, cancellable, lastFetchAtS, inFlight: {}};
}

export function stopRun(run) {
    run.alive = false;
    run.cancellable?.cancel();
}

export function dueReads(run, providers, nowS) {
    return dueProviders(providers, run.states, run.lastFetchAtS, nowS);
}

export function beginRead(run, p, nowS) {
    if (!run.alive || run.inFlight[p.id]) return null;
    run.inFlight[p.id] = true;
    run.lastFetchAtS[p.id] = nowS;
    const prev = run.states[p.id] ?? NEVER_FETCHED;
    return {prev};
}

// Returns false (and changes nothing) when the cycle was stopped meanwhile.
export function finishRead(run, p, next) {
    if (!run.alive) return false;
    run.inFlight[p.id] = false;
    run.states = {...run.states, [p.id]: next};
    return true;
}
