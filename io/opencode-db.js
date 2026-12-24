// Adapted from herdr-usage-limits (MIT, Anton Nozikov), helpers/opencode-db.sh @ cfa2583.
// Differs from upstream: JavaScript instead of shell, and the session mode is removed.
// OpenCode's database is only ever read, by `sqlite3 -readonly`. The SQL is in sql/.
import Gio from 'gi://Gio';

import {runCli} from './process.js';

export const dbPath = ctx => `${ctx.dataHome}/opencode/opencode.db`;

export function readText(path, cancellable = null) {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path(path).load_contents_async(cancellable, (file, result) => {
            try {
                resolve(new TextDecoder().decode(file.load_contents_finish(result)[1]));
            } catch (error) {
                reject(error);
            }
        });
    });
}

export function exists(path, cancellable = null) {
    return new Promise(resolve => {
        const file = Gio.File.new_for_path(path);
        const flags = Gio.FileQueryInfoFlags.NONE;
        file.query_info_async('standard::type', flags, 0, cancellable, (source, result) => {
            try {
                resolve(source.query_info_finish(result).get_file_type() === Gio.FileType.REGULAR);
            } catch {
                resolve(false);
            }
        });
    });
}

// Null when there is no sqlite3 or the query fails.
async function query(ctx, sql, cancellable) {
    const sqlite = ctx.findProgram('sqlite3');
    if (!sqlite) return null;
    const argv = [sqlite, '-readonly', '-batch', '-cmd', '.timeout 2000', dbPath(ctx), sql];
    const {status, stdout} = await runCli(argv, {deadlineS: ctx.deadlineS.sqlite, cancellable});
    return status === 0 ? stdout : null;
}

const adapter = (ctx, name, cancellable) => readText(`${ctx.extensionDir}/io/sql/${name}.sql`, cancellable);

async function tablesOf(ctx, cancellable) {
    if (!(await exists(dbPath(ctx), cancellable))) return null;
    const names = await query(
        ctx,
        "select group_concat(name, ',') from sqlite_master where type = 'table';",
        cancellable,
    );
    return names === null ? null : new Set(names.trim().split(','));
}

// `mode` is 'go-key' (the key alone) or 'sign-in' (`token|organization`); '' when there is none.
export async function storedCredential(ctx, mode, cancellable) {
    const tables = await tablesOf(ctx, cancellable);
    if (!tables?.has('credential')) return '';
    const out = await query(ctx, await adapter(ctx, mode, cancellable), cancellable);
    return out?.trim() ?? '';
}

// Token totals of today and of the last 7 days as JSON, or null when they cannot be read.
// A database may hold the legacy tables, the current ones or both.
export async function databaseSpend(ctx, cancellable) {
    const tables = await tablesOf(ctx, cancellable);
    if (!tables) return null;
    const stores = [];
    if (tables.has('session') && tables.has('message')) stores.push(['legacy', 'v1']);
    if (tables.has('session_v2') && tables.has('session_message')) stores.push(['current', 'v2']);
    if (stores.length === 0) return null;
    const views = [];
    for (const [store] of stores) views.push(await adapter(ctx, `${store}-spend`, cancellable));
    const union = kind => stores.map(([, v]) => `select * from ul_spend_${kind}_${v}`).join(' union all ');
    const sql = `begin;
create temp view ul_clock as select
  cast(strftime('%s', 'now') as integer) * 1000 + 999 as now_ms,
  cast(strftime('%s', 'now', 'localtime', 'start of day', 'utc') as integer) * 1000 as today_start,
  cast(strftime('%s', 'now', 'localtime', 'start of day', '-6 days', 'utc') as integer) * 1000 as week_start;
${views.join('\n')}
create temp view ul_spend_sessions as ${union('sessions')};
create temp view ul_spend_messages as ${union('messages')};
${await adapter(ctx, 'spend', cancellable)}
commit;`;
    return (await query(ctx, sql, cancellable))?.trim() ?? null;
}
