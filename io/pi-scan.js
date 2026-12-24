#!@GJS@ -m
// Adapted from herdr-usage-limits (MIT, Anton Nozikov), helpers/pi-spend.sh and
// helpers/awk/pi-replies.awk @ cfa2583. Differs from upstream: GJS instead of shell and awk.
//
// Adds up the tokens of Pi's session files. It runs in its own process: the files can be large,
// and neither reading them nor collecting that garbage may happen inside the shell.
// Arguments: Pi's directory and the current time in seconds. Prints {"today": n, "week": n}.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const NOT_INSTALLED = 127;
const UNREADABLE = 1;
const MAX_AGE_S = 8 * 86400;
const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const ATTRIBUTES = 'standard::name,standard::type,time::modified,access::can-read';

const [piDir, now] = [System.programArgs[0], Number(System.programArgs[1])];
const root = Gio.File.new_for_path(`${piDir}/agent/sessions`);

const date = new Date(now * 1000);
const todayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
const weekStart = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 6).getTime();
const totals = {today: 0, week: 0};

const positive = v => (Number.isSafeInteger(v) && v > 0 ? v : 0);

function count(line) {
    if (!line.startsWith('{"type":"message"')) return;
    let entry;
    try {
        entry = JSON.parse(line);
    } catch {
        return;
    }
    const usage = entry.message?.usage;
    if (entry.message?.role !== 'assistant' || !usage || !TIMESTAMP.test(entry.timestamp)) return;
    const at = Date.parse(entry.timestamp);
    const tokens =
        positive(usage.totalTokens) ||
        positive(usage.input) + positive(usage.output) + positive(usage.cacheRead) + positive(usage.cacheWrite);
    if (at >= weekStart) totals.week += tokens;
    if (at >= todayStart) totals.today += tokens;
}

function readSession(file) {
    const stream = new Gio.DataInputStream({base_stream: file.read(null)});
    const decoder = new TextDecoder();
    for (;;) {
        const [bytes] = stream.read_line(null);
        if (bytes === null) break;
        count(decoder.decode(bytes));
    }
    stream.close(null);
}

// Symlinks are not followed.
function walk(dir) {
    const list = dir.enumerate_children(ATTRIBUTES, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    for (let info = list.next_file(null); info; info = list.next_file(null)) {
        const child = dir.get_child(info.get_name());
        try {
            if (info.get_file_type() === Gio.FileType.DIRECTORY) {
                walk(child);
            } else if (
                info.get_file_type() === Gio.FileType.REGULAR &&
                info.get_name().endsWith('.jsonl') &&
                now - info.get_attribute_uint64('time::modified') < MAX_AGE_S
            ) {
                readSession(child);
            }
        } catch {
            // One unreadable file or directory does not hide the rest.
        }
    }
}

if (!GLib.file_test(root.get_path(), GLib.FileTest.IS_DIR)) System.exit(NOT_INSTALLED);
try {
    walk(root);
} catch {
    System.exit(UNREADABLE);
}
print(JSON.stringify(totals));
