// Adapted from herdr-usage-limits (MIT, Anton Nozikov), providers/opencode.js @ cfa2583.
// Differs from upstream: translated error, and shown as one provider with OpenCode Go.
import {spendReport, errorReport} from '../lib/report.js';
import {_} from '../lib/i18n.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = v => (v > 0 ? v : 0);

const missingOrNumber = v => v === undefined || isNum(v);
const missingOrObject = v => v === undefined || isObj(v);

function totalInKnownFormat(reply) {
    const t = reply?.tokens;
    if (!isObj(t) || !isNum(t.input) || !isNum(t.output)) return null;
    if (!missingOrNumber(t.reasoning) || !missingOrObject(t.cache)) return null;
    const c = t.cache ?? {};
    if (!missingOrNumber(c.read) || !missingOrNumber(c.write)) return null;
    return num(t.input) + num(t.output) + num(t.reasoning) + num(c.read) + num(c.write);
}

export function parse(text, now) {
    let data;
    try {
        data = JSON.parse(String(text ?? ''));
    } catch {
        data = null;
    }
    const today = totalInKnownFormat(data?.today);
    const week = totalInKnownFormat(data?.week);
    if (today === null || week === null) return errorReport(_('No stats from OpenCode'));
    return spendReport(now, today, week);
}

export default {
    id: 'opencode',
    name: 'OpenCode',
    userId: 'opencode',
    userName: 'OpenCode',
    failedText: () => _("Couldn't read the tokens"),
    icon: 'opencode-symbolic.svg',
    kind: 'spend',
    helper: 'helpers/opencode-spend.sh',
    parse,
};
