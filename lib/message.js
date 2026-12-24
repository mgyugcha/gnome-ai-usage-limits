// Raw CLI and API replies can carry URLs, multi-line JSON or "body=" dumps; none of that may
// reach the panel or the menu.
const MAX_CHARS = 120;
const MESSAGE_FIELD = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const URL = /\bhttps?:\/\/\S+/g;
const BODY_DUMP = /\s*body=[\s\S]*$/;
const JSON_LIKE = /^["{[]|"\s*:/;

function unescaped(value) {
    try {
        return JSON.parse(`"${value}"`);
    } catch {
        return value;
    }
}

export function oneLine(raw, fallback) {
    const text = String(raw ?? '');
    const field = MESSAGE_FIELD.exec(text);
    const source = field ? unescaped(field[1]) : text.replace(BODY_DUMP, '').replace(URL, '');
    const line =
        source
            .split('\n')
            .map(s => s.replace(/\s+/g, ' ').trim())
            .find(s => s !== '' && !JSON_LIKE.test(s)) ?? '';
    if (line === '' || JSON_LIKE.test(line)) return fallback;
    return line.length > MAX_CHARS ? `${line.slice(0, MAX_CHARS - 1)}…` : line;
}
