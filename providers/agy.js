// Adapted from herdr-usage-limits (MIT, Anton Nozikov), providers/agy.js @ cfa2583.
// Differs from upstream: no plan lookup.
import {makeWindow, okReport, errorReport, toEpoch, jsonLines} from '../lib/report.js';
import {_, fmt} from '../lib/i18n.js';
import {offBarByDefaultFor, splitAgyKey} from '../lib/limit-rules.js';
import {AGY_SPAN_S, labelOf} from '../lib/labels.js';

const ORDER = ['gemini-5h', 'gemini-weekly', '3p-5h', '3p-weekly'];

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const usedPercent = b => (1 - b.remaining_fraction) * 100;
const listOf = v => (Array.isArray(v) ? v : []);
const hasReading = b =>
    isObject(b) &&
    typeof b.id === 'string' &&
    typeof b.remaining_fraction === 'number' &&
    Number.isFinite(b.remaining_fraction);

function windowFrom(b) {
    return makeWindow({
        id: b.id,
        long: labelOf('agy', {id: b.id}),
        percent: usedPercent(b),
        resetsAt: toEpoch(b.reset_time),
        durationSec: AGY_SPAN_S[splitAgyKey(b.id).span] ?? null,
        offBarByDefault: offBarByDefaultFor('agy', {id: b.id}),
    });
}

const rank = key => (ORDER.includes(key) ? ORDER.indexOf(key) : ORDER.length);
const byRank = (a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id);

const bucketsOf = reply => listOf(reply.command?.data?.groups).flatMap(g => listOf(g?.buckets));

const PROBLEMS = {
    'old-version': () => fmt(_('Needs agy {version} or newer'), {version: '1.1.11'}),
    'signed-out': () => _('Sign in to agy to see its limits'),
    'unreachable': () => _("agy couldn't reach Antigravity"),
};

export function parse(text, now) {
    const lines = jsonLines(text);
    const reply = lines.find(m => m.problem || m.status);
    if (!reply) return errorReport(_('No reply from agy'));
    if (reply.problem) return errorReport((PROBLEMS[reply.problem] ?? (() => _('No reply from agy')))());
    if (reply.status !== 'SUCCESS') return errorReport(_('agy could not read usage'));
    const windows = bucketsOf(reply).filter(hasReading).sort(byRank).map(windowFrom);
    if (windows.length === 0) return errorReport(_("No limits in agy's quota"));
    return okReport(now, windows);
}

export default {
    id: 'agy',
    name: 'Antigravity',
    icon: 'agy-symbolic.svg',
    helper: 'helpers/agy-limits.sh',
    // Each read starts agy and the MCP servers configured in it, so it runs less often.
    everyS: 15 * 60,
    parse,
};
