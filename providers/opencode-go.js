// Adapted from herdr-usage-limits (MIT, Anton Nozikov), providers/opencode-go.js @ cfa2583.
// Differs from upstream: the helper reports errors as codes (helpers/opencode-go.sh),
// so the text is translated here instead of in shell.
import {makeWindow, okReport, errorReport, toEpoch} from '../lib/report.js';
import {oneLine} from '../lib/message.js';
import {_, fmt} from '../lib/i18n.js';
import {labelOf} from '../lib/labels.js';

const HOUR = 3600;
const WEEK = 7 * HOUR * 24;

const METERS = [
    {key: 'rolling', id: 'session', durationSec: 5 * HOUR},
    {key: 'weekly', id: 'weekly', durationSec: WEEK},
    {key: 'monthly', id: 'monthly', durationSec: null},
];

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPercent = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

function meterWindow(m, meter) {
    const resetsAt = toEpoch(meter?.resetsAt);
    if (!isObj(meter) || !isPercent(meter.percent) || resetsAt == null) return null;
    return makeWindow({
        id: m.id,
        long: labelOf('opencode-go', m),
        percent: meter.percent,
        resetsAt,
        durationSec: m.durationSec,
    });
}

const ERROR_CODES = {
    rejected: () => _('OpenCode Go rejected the key'),
    workspace: () => _('The OpenCode Go workspace id has invalid characters'),
    http: error => fmt(_('OpenCode Go answered HTTP {status}'), {status: String(error.status ?? '?')}),
};

function errorMessage(error) {
    const known = typeof error.code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CODES, error.code);
    return known ? ERROR_CODES[error.code](error) : oneLine(error.message, _('No reply from OpenCode Go'));
}

export function parse(text, now) {
    let data;
    try {
        data = JSON.parse(String(text ?? ''));
    } catch {
        data = null;
    }
    if (isObj(data?.error)) return errorReport(errorMessage(data.error));
    const usage = data?.usage;
    if (!isObj(usage)) return errorReport(_('No usage from OpenCode Go'));
    const windows = METERS.map(m => meterWindow(m, usage[m.key]));
    if (windows.includes(null)) return errorReport(_('Incomplete usage from OpenCode Go'));
    return okReport(now, windows);
}

export default {
    id: 'opencode-go',
    name: 'OpenCode Go',
    userId: 'opencode',
    userName: 'OpenCode',
    failedText: () => _("Couldn't read the limits"),
    icon: 'opencode-symbolic.svg',
    helper: 'helpers/opencode-go.sh',
    parse,
};
