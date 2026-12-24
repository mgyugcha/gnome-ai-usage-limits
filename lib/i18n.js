import GLib from 'gi://GLib';

const DOMAIN = 'ai-usage-limits';

export const _ = text => GLib.dgettext(DOMAIN, text);

export function fmt(template, values) {
    return template.replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
    );
}
