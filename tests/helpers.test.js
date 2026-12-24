// Runs the shell helpers for real, with HOME and the binaries pointed at temp
// fixtures. No real CLI, account, key or service is touched: unset variables
// fall back to empty temp directories, and the one network case uses a closed local port.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assertEqual, tempDir} from './support.js';
import {runHelper} from '../io/runner.js';
import {parse as parseCodex} from '../providers/codex.js';
import {parse as parseClaude} from '../providers/claude.js';
import {parse as parseSpend} from '../providers/opencode.js';
import claude from '../providers/claude.js';
import codex from '../providers/codex.js';
import agy from '../providers/agy.js';
import opencodeGo from '../providers/opencode-go.js';
import opencode from '../providers/opencode.js';
import pi from '../providers/pi.js';

const REPO = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent()
    .get_path();
const ROOT = tempDir('helpers');
const HOME = `${ROOT}/home`;
GLib.mkdir_with_parents(`${HOME}/.config`, 0o700);
GLib.mkdir_with_parents(`${ROOT}/bin`, 0o700);

const NOW = 1798000000;
const ENV_KEYS = [
    'HOME',
    'XDG_DATA_HOME',
    'AI_USAGE_LIMITS_CLAUDE_BIN',
    'AI_USAGE_LIMITS_CODEX_BIN',
    'AI_USAGE_LIMITS_AGY_BIN',
    'AI_USAGE_LIMITS_OPENCODE_BIN',
    'AI_USAGE_LIMITS_OPENCODE_DB',
    'AI_USAGE_LIMITS_OPENCODE_GO_KEY',
    'AI_USAGE_LIMITS_OPENCODE_GO_AUTH',
    'AI_USAGE_LIMITS_OPENCODE_GO_URL',
    'AI_USAGE_LIMITS_OPENCODE_GO_ORG',
];

async function withEnv(vars, fn) {
    const saved = Object.fromEntries(ENV_KEYS.map(k => [k, GLib.getenv(k)]));
    for (const k of ENV_KEYS) GLib.unsetenv(k);
    GLib.setenv('HOME', HOME, true);
    GLib.setenv('XDG_DATA_HOME', `${ROOT}/xdg`, true);
    for (const [k, v] of Object.entries(vars)) GLib.setenv(k, v, true);
    try {
        return await fn();
    } finally {
        for (const k of ENV_KEYS) {
            if (saved[k] == null) GLib.unsetenv(k);
            else GLib.setenv(k, saved[k], true);
        }
    }
}

const missingBin = `${ROOT}/bin/does-not-exist`;

function fakeBin(name, body) {
    const path = `${ROOT}/bin/${name}`;
    GLib.file_set_contents(path, `#!/bin/sh\n${body}\n`);
    Gio.File.new_for_path(path).set_attribute_uint32('unix::mode', 0o755, Gio.FileQueryInfoFlags.NONE, null);
    return path;
}

const run = provider => runHelper(REPO, provider);

test('helpers: a CLI that is not installed exits 127 (claude, codex, agy, opencode)', async () => {
    await withEnv(
        {
            AI_USAGE_LIMITS_CLAUDE_BIN: missingBin,
            AI_USAGE_LIMITS_CODEX_BIN: missingBin,
            AI_USAGE_LIMITS_AGY_BIN: missingBin,
            AI_USAGE_LIMITS_OPENCODE_BIN: missingBin,
        },
        async () => {
            assertEqual(
                [(await run(claude)).code, (await run(codex)).code, (await run(agy)).code, (await run(opencode)).code],
                [127, 127, 127, 127],
            );
        },
    );
});

test('helpers: pi without ~/.pi is not installed (127)', async () => {
    await withEnv({}, async () => assertEqual((await run(pi)).code, 127));
});

test('OpenCode Go without a key is not installed (127), and no key file is needed', async () => {
    await withEnv({AI_USAGE_LIMITS_OPENCODE_DB: `${ROOT}/no-such.db`}, async () => {
        assertEqual((await run(opencodeGo)).code, 127);
    });
});

test('OpenCode Go: an unreachable endpoint gives no reply and never prints the key', async () => {
    await withEnv(
        {
            AI_USAGE_LIMITS_OPENCODE_GO_KEY: 'fixture-key-not-real',
            AI_USAGE_LIMITS_OPENCODE_GO_URL: 'http://127.0.0.1:9/usage',
        },
        async () => {
            const r = await run(opencodeGo);
            assertEqual([r.code, r.stdout], [1, '']);
        },
    );
});

test('Codex: a 401 from the app-server becomes one line in the menu, end to end', async () => {
    const reply = JSON.stringify({
        id: 2,
        error: {code: 401, message: '{\n  "error": {\n    "message": "Your subscription is not active"\n  }\n}'},
    });
    const bin = fakeBin('codex-fixture', `printf '%s\\n' '${reply.replace(/'/g, "'\\''")}'`);
    await withEnv({AI_USAGE_LIMITS_CODEX_BIN: bin}, async () => {
        const r = await run(codex);
        assertEqual(r.code, 0);
        const report = parseCodex(r.stdout, NOW);
        assertEqual([report.status, report.message], ['error', 'Your subscription is not active']);
    });
});

test('Claude: a control reply from a fixture CLI is read end to end', async () => {
    const reply = JSON.stringify({
        type: 'control_response',
        response: {
            subtype: 'success',
            response: {rate_limits: {limits: [{kind: 'session', percent: 31, resets_at: 1798000000}]}},
        },
    });
    const bin = fakeBin('claude-fixture', `printf '%s\\n' '${reply}'`);
    await withEnv({AI_USAGE_LIMITS_CLAUDE_BIN: bin}, async () => {
        const r = await run(claude);
        assertEqual(r.code, 0);
        assertEqual(parseClaude(r.stdout, NOW).windows[0].percent, 31);
    });
});

test('OpenCode: today and week stats from a fixture CLI are read end to end', async () => {
    const stats = '{"tokens":{"input":10,"output":5}}';
    const bin = fakeBin('opencode-fixture', `printf '%s\\n' '${stats}'`);
    await withEnv({AI_USAGE_LIMITS_OPENCODE_BIN: bin}, async () => {
        const r = await run(opencode);
        assertEqual(r.code, 0);
        assertEqual(parseSpend(r.stdout, NOW).spend, {today: 15, week: 15});
    });
});

test('no runtime dependency on Herdr (env names, app paths, imports); attribution comments are allowed', () => {
    const pattern = 'HERDR|herdr-app|from .herdr.|mods/usage-limits';
    const [, out] = GLib.spawn_command_line_sync(
        `sh -c "grep -rEl '${pattern}' ${REPO}/helpers ${REPO}/lib ${REPO}/providers ${REPO}/io ${REPO}/ui ${REPO}/extension.js ${REPO}/prefs.js; true"`,
    );
    assertEqual(new TextDecoder().decode(out ?? new Uint8Array()).trim(), '');
});
