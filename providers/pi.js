// Adapted from herdr-usage-limits (MIT, Anton Nozikov), providers/pi.js @ cfa2583.
// Differs from upstream: only the icon reference (a symbolic icon of this extension).
import {spendReport} from '../lib/report.js';

const LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) (\d+)$/;

export function parse(text, now) {
    const d = new Date(now * 1000);
    const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const weekStart = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6).getTime();
    let day = 0;
    let week = 0;
    for (const line of String(text ?? '').split('\n')) {
        const m = LINE.exec(line.trim());
        if (!m) continue;
        const at = Date.parse(m[1]);
        const n = Number(m[2]);
        if (!Number.isFinite(at) || !Number.isSafeInteger(n)) continue;
        if (at >= weekStart) week += n;
        if (at >= today) day += n;
    }
    return spendReport(now, day, week);
}

export default {
    id: 'pi',
    name: 'Pi',
    icon: 'pi-symbolic.svg',
    kind: 'spend',
    helper: 'helpers/pi-spend.sh',
    parse,
};
