// Adapted from herdr-usage-limits (MIT, Anton Nozikov), lib/format.js @ cfa2583.
// Differs from upstream: translated texts, and pace only says whether usage is ahead of time.
import {_, fmt} from './i18n.js';

const WARN = 70;
const HOT = 90;
const PACE_MARGIN_POINTS = 10;

export function timeLeft(sec) {
    const s = Math.max(0, Math.floor(sec));
    if (s < 60) return _('<1 min');
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return fmt(_('{d} d {h} h'), {d, h});
    if (h > 0) return fmt(_('{h} h {m} min'), {h, m});
    return fmt(_('{m} min'), {m});
}

export function tokens(n) {
    if (n < 1000) return String(n);
    if (n < 999500) return `${Math.round(n / 1000)}k`;
    return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

export function level(percent) {
    if (percent >= HOT) return 'hot';
    if (percent >= WARN) return 'warn';
    return 'ok';
}

export function pace(w, now) {
    if (w.resetsAt == null || !w.durationSec) return null;
    const elapsed = Math.min(1, Math.max(0, 1 - (w.resetsAt - now) / w.durationSec));
    return {elapsed, ahead: w.percent > elapsed * 100 + PACE_MARGIN_POINTS};
}

export function ago(epoch, now) {
    const s = Math.max(0, now - epoch);
    if (s < 90) return _('just now');
    if (s < 3600) return fmt(_('{n} min ago'), {n: Math.round(s / 60)});
    if (s < 86400) return fmt(_('{n} h ago'), {n: Math.round(s / 3600)});
    return fmt(_('{n} d ago'), {n: Math.round(s / 86400)});
}
