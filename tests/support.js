import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const cases = [];
let runDir = null;

// A directory for one test file, under a temporary directory of this run (it respects TMPDIR).
export function tempDir(name) {
    runDir ??= GLib.Dir.make_tmp('ai-usage-tests-XXXXXX');
    const path = `${runDir}/${name}`;
    GLib.mkdir_with_parents(path, 0o700);
    return path;
}

function remove(file) {
    const type = file.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    if (type === Gio.FileType.DIRECTORY) {
        const list = file.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        for (let info = list.next_file(null); info; info = list.next_file(null))
            remove(file.get_child(info.get_name()));
    }
    file.delete(null);
}

export function removeTempDirs() {
    if (runDir) remove(Gio.File.new_for_path(runDir));
    runDir = null;
}

export function test(name, fn) {
    cases.push({name, fn});
}

export function assertEqual(actual, expected, message = '') {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${message} expected ${e}, got ${a}`.trim());
}

export function assertTrue(condition, message = 'assertion failed') {
    if (!condition) throw new Error(message);
}

export async function runAll() {
    let failed = 0;
    for (const {name, fn} of cases) {
        try {
            await fn();
            print(`ok   ${name}`);
        } catch (error) {
            failed++;
            print(`FAIL ${name}\n     ${error.message}`);
        }
    }
    print(`${cases.length - failed}/${cases.length} passed`);
    return failed;
}
