// Adapted from herdr-usage-limits (MIT, Anton Nozikov), lib/fetch-state.js and lib/state.js @ cfa2583.
// Differs from upstream: no slow plan lookup, translated errors, and a session-log snapshot is not a
// reading, so a failed fetch keeps only the last reading obtained from the live source.
import {errorReport} from './report.js';
import {_, fmt} from './i18n.js';

const NOT_FOUND_EXIT_CODE = 127;
export const NEVER_FETCHED = {report: null, lastGood: null, installed: null};

const isSpend = p => p.kind === 'spend';
const spendFailed = p => errorReport(fmt(_("Couldn't count {name} tokens"), {name: p.name}));

export function nextState(prev, report, installed) {
    const lastGood = prev?.lastGood ?? null;
    if (!installed) return {report: null, lastGood, installed: false};
    if (report.status === 'ok') return {report, lastGood: report, installed: true};
    return {report, lastGood, installed: true};
}

export function fetchedState(prev, p, result, now) {
    if (result.code === NOT_FOUND_EXIT_CODE) return nextState(prev, null, false);
    if (isSpend(p) && result.code !== 0) return nextState(prev, spendFailed(p), true);
    return nextState(prev, p.parse(result.stdout, now), true);
}

// A crash is an internal error: its text means nothing to the user, so the menu gets a fixed one.
export function crashedState(prev, p) {
    if (isSpend(p)) return nextState(prev, spendFailed(p), true);
    return {...prev, report: errorReport(_("Couldn't read usage"))};
}
