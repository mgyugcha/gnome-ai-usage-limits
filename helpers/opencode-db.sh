#!/bin/sh
# Adapted from herdr-usage-limits (MIT, Anton Nozikov), helpers/opencode-db.sh @ cfa2583.
# Changes: AI_USAGE_LIMITS_* names; the session mode (not used here) is removed.
mode=$1
db=$2
NO_READING=1
sqlite=${AI_USAGE_LIMITS_SQLITE_BIN:-sqlite3}
adapters=$(dirname "$0")/opencode

case "$mode" in
  spend)
    names=ul_spend_
    files=-spend
    ;;
  go-key | sign-in) ;;
  *) exit "$NO_READING" ;;
esac

command -v "$sqlite" >/dev/null 2>&1 || exit "$NO_READING"
[ -f "$db" ] || exit "$NO_READING"

read_only() { "$sqlite" -readonly -batch -cmd '.timeout 2000' "$db" "$1" </dev/null 2>/dev/null; }

tables=$(read_only "select ',' || group_concat(name, ',') || ',' from sqlite_master where type = 'table';") || exit "$NO_READING"

has_tables() {
  for table; do
    case "$tables" in *,"$table",*) ;; *) return 1 ;; esac
  done
}

case "$mode" in
  go-key | sign-in)
    has_tables credential || exit "$NO_READING"
    query=$(cat "$adapters/$mode.sql") || exit "$NO_READING"
    read_only "$query" || exit "$NO_READING"
    exit 0
    ;;
esac

views=
sessions=
messages=
add_store() {
  views="$views
$(cat "$adapters/$1$files.sql")" || exit "$NO_READING"
  sessions="${sessions:+$sessions union all }select * from ${names}sessions_$2"
  messages="${messages:+$messages union all }select * from ${names}messages_$2"
}

legacy_store_present() {
  has_tables session message || return 1
  [ "$mode" = spend ] || has_tables part
}

if legacy_store_present; then add_store legacy v1; fi
if has_tables session_v2 session_message; then add_store current v2; fi
[ -n "$sessions" ] || exit "$NO_READING"

spend() {
  query=$(cat "$adapters/spend.sql") || exit "$NO_READING"
  read_only "begin;
  create temp view ul_clock as select
    cast(strftime('%s', 'now') as integer) * 1000 + 999 as now_ms,
    cast(strftime('%s', 'now', 'localtime', 'start of day', 'utc') as integer) * 1000 as today_start,
    cast(strftime('%s', 'now', 'localtime', 'start of day', '-6 days', 'utc') as integer) * 1000 as week_start;
  $views
  create temp view ul_spend_sessions as $sessions;
  create temp view ul_spend_messages as $messages;
  $query
  commit;" || exit "$NO_READING"
}

"$mode"
