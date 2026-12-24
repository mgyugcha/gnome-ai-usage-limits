// Adapted from herdr-usage-limits (MIT, Anton Nozikov), helpers/opencode-go.sh @ cfa2583.
// Differs from upstream: JavaScript and libsoup instead of shell and curl; errors are codes that
// providers/opencode-go.js translates.
// The key only ever goes into the request's Authorization header: never into argv, logs or messages.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

import {readText, storedCredential} from './opencode-db.js';
import {cancelLater, joinBytes, later} from './process.js';

export const GO_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
const MAX_BODY_BYTES = 1024 * 1024;
const TOKEN = /^[A-Za-z0-9._-]+$/;

// ---- Where the credential comes from ----
// In this order, the first that gives a key wins:
//   1. AI_USAGE_LIMITS_OPENCODE_GO_KEY, then the file named by AI_USAGE_LIMITS_OPENCODE_GO_AUTH
//   2. the OpenCode Go key in OpenCode's database
//   3. the auth.json files of OpenCode and Pi: in each, `opencode-go` and then `opencode`
//   4. OpenCode's sign-in in the database, with its organization

// An entry holding another object is passed over, as upstream does.
const isFlat = entry => entry !== null && typeof entry === 'object' && !/[{}]/.test(JSON.stringify(entry).slice(1, -1));

async function keyInFiles(paths, cancellable) {
    for (const path of paths) {
        try {
            const data = JSON.parse(await readText(path, cancellable));
            for (const name of ['opencode-go', 'opencode']) {
                const entry = data?.[name];
                if (isFlat(entry) && typeof entry.key === 'string' && entry.key) return entry.key;
            }
        } catch {
            // Missing, unreadable or not JSON: the next file is tried.
        }
    }
    return '';
}

// {key, org}, both '' when there is none.
async function findCredential(ctx, cancellable) {
    const env = name => ctx.getenv(`AI_USAGE_LIMITS_OPENCODE_GO_${name}`) || '';
    const org = env('ORG');
    const key =
        env('KEY') ||
        (await keyInFiles(env('AUTH') ? [env('AUTH')] : [], cancellable)) ||
        (await storedCredential(ctx, 'go-key', cancellable)) ||
        (await keyInFiles(
            [
                `${ctx.dataHome}/opencode/auth.json`,
                `${ctx.home}/.config/opencode/auth.json`,
                `${ctx.home}/.pi/agent/auth.json`,
            ],
            cancellable,
        ));
    if (key) return {key, org};
    const [token, ...rest] = (await storedCredential(ctx, 'sign-in', cancellable)).split('|');
    return {key: token, org: org || (token ? rest.join('|') : '')};
}

// ---- The request ----

function send(session, message, cancellable) {
    return new Promise((resolve, reject) => {
        session.send_async(message, GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
            try {
                resolve(source.send_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

function chunkOf(stream, cancellable) {
    return new Promise((resolve, reject) => {
        stream.read_bytes_async(64 * 1024, GLib.PRIORITY_LOW, cancellable, (source, result) => {
            try {
                resolve(source.read_bytes_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

async function bodyOf(stream, cancellable) {
    const chunks = [];
    let size = 0;
    for (;;) {
        const bytes = await chunkOf(stream, cancellable);
        if (bytes.get_size() === 0) return new TextDecoder().decode(joinBytes(chunks));
        size += bytes.get_size();
        if (size > MAX_BODY_BYTES) throw new Error('reply too large');
        chunks.push(bytes.toArray());
    }
}

// {status, body}, or null when there is no reply within the deadline.
async function get(ctx, headers, cancellable) {
    const limit = new Gio.Cancellable();
    const timerId = later(ctx.deadlineS.go * 1000, () => limit.cancel());
    const cancelId = cancellable?.connect(() => {
        cancelLater(timerId);
        limit.cancel();
    });
    const session = new Soup.Session({user_agent: 'ai-usage-limits'});
    let stream = null;
    try {
        const message = Soup.Message.new('GET', ctx.goUrl);
        // A redirect would take the key to another address.
        message.set_flags(Soup.MessageFlags.NO_REDIRECT);
        for (const [name, value] of headers) message.get_request_headers().append(name, value);
        stream = await send(session, message, limit);
        const body = await bodyOf(stream, limit);
        return {status: message.get_status(), body};
    } catch {
        return null;
    } finally {
        cancelLater(timerId);
        if (cancelId && !cancellable.is_cancelled()) cancellable.disconnect(cancelId);
        // abort() leaves an already open reply, and its connection, alive.
        stream?.close_async(GLib.PRIORITY_DEFAULT, null, null);
        session.abort();
    }
}

const reply = body => ({code: 0, stdout: body});
const errorReply = error => reply(JSON.stringify({error}));
const NOT_INSTALLED = {code: 127, stdout: ''};
const NO_REPLY = {code: 1, stdout: ''};

export async function readOpencodeGo(ctx, cancellable) {
    const {key, org} = await findCredential(ctx, cancellable);
    if (!TOKEN.test(key)) return NOT_INSTALLED;
    if (org && !TOKEN.test(org)) return errorReply({code: 'workspace'});
    if (cancellable?.is_cancelled()) return NO_REPLY;
    const headers = [
        ['Authorization', `Bearer ${key}`],
        ['Accept', 'application/json'],
    ];
    if (org) headers.push(['x-opencode-org-id', org]);
    const response = await get(ctx, headers, cancellable);
    if (!response) return NO_REPLY;
    if (response.status === 200) return reply(response.body);
    if (response.status === 401) return errorReply({code: 'rejected'});
    if (response.status === 403) return NOT_INSTALLED;
    return errorReply({code: 'http', status: String(response.status)});
}
