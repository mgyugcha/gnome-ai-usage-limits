#!/bin/sh
# Adapted from herdr-usage-limits (MIT, Anton Nozikov), helpers/codex-limits.sh @ cfa2583.
# Changes: no session-log snapshot (only a live app-server reading counts),
# AI_USAGE_LIMITS_* names, and a trap that removes the temporary directory and the
# app-server child when stopped.
NOT_INSTALLED=127
NO_READING=1
DEADLINE_S=15
EXIT_GRACE_ROUNDS=10

CODEX=$(command -v "${AI_USAGE_LIMITS_CODEX_BIN:-codex}" 2>/dev/null) || exit "$NOT_INSTALLED"

dir=$(mktemp -d "${TMPDIR:-/tmp}/ai-usage-limits-codex-limits.XXXXXX") || exit "$NO_READING"
pid=
trap 'kill "$pid" 2>/dev/null; rm -rf "$dir"' EXIT
trap 'exit 1' HUP INT TERM
out="$dir/out"
: >"$out"
end=$(($(date +%s) + DEADLINE_S))

answered() { grep -q '"id":2' "$1" 2>/dev/null; }

requests_held_open_until_answered() {
  printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"ai-usage-limits","version":"1.0"}}}'
  printf '%s\n' '{"jsonrpc":"2.0","method":"initialized"}'
  printf '%s\n' '{"jsonrpc":"2.0","id":2,"method":"account/rateLimits/read","params":{}}'
  while [ "$(date +%s)" -lt "$end" ] && [ -f "$out" ] && ! answered "$out"; do
    sleep 0.2
  done
}

requests_held_open_until_answered 2>/dev/null | "$CODEX" app-server >"$out" 2>/dev/null &
pid=$!

while [ "$(date +%s)" -lt "$end" ]; do
  if answered "$out"; then break; fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.2
done
if answered "$out"; then
  i=0
  while [ "$i" -lt "$EXIT_GRACE_ROUNDS" ] && kill -0 "$pid" 2>/dev/null; do
    sleep 0.2
    i=$((i + 1))
  done
fi
kill "$pid" 2>/dev/null
wait "$pid" 2>/dev/null

if grep -m1 '"id":2' "$out"; then exit 0; fi
exit "$NO_READING"
