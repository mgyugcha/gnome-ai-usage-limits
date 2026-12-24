// Adapted from herdr-usage-limits (MIT, Anton Nozikov), providers/pi.js @ cfa2583.
// Differs from upstream: the totals come added up (io/pi-scan.js), and the icon is this extension's.
import {spendReport, errorReport} from '../lib/report.js';
import {_} from '../lib/i18n.js';

export function parse(text, now) {
    let totals;
    try {
        totals = JSON.parse(String(text ?? ''));
    } catch {
        return errorReport(_('No stats from Pi'));
    }
    return spendReport(now, totals.today, totals.week);
}

export default {
    id: 'pi',
    name: 'Pi',
    icon: 'pi-symbolic.svg',
    kind: 'spend',
    parse,
};
