#!/bin/sh
# Adapted from herdr-usage-limits (MIT, Anton Nozikov), helpers/claude-usage.sh @ cfa2583.
# Changes: single account (no config-dir argument), AI_USAGE_LIMITS_* names, and
# a trap that removes the temporary directory and the CLI child when stopped.
NOT_INSTALLED=127
NO_REPLY=1
DEADLINE_S=15
REQUEST='{"type":"control_request","request_id":"ai-usage-limits","request":{"subtype":"get_usage","skip_behaviors":true}}'

CLAUDE=$(command -v "${AI_USAGE_LIMITS_CLAUDE_BIN:-claude}" 2>/dev/null) || exit "$NOT_INSTALLED"

dir=$(mktemp -d "${TMPDIR:-/tmp}/ai-usage-limits-claude-usage.XXXXXX") || exit "$NO_REPLY"
pid=
trap 'kill "$pid" 2>/dev/null; rm -rf "$dir"' EXIT
trap 'exit 1' HUP INT TERM
out="$dir/out"

ask_with_the_request_in_a_regular_file() {
  printf '%s\n' "$REQUEST" >"$dir/in"
  "$CLAUDE" -p --safe-mode --no-session-persistence \
    --input-format stream-json --output-format stream-json --verbose \
    <"$dir/in" >"$out" 2>/dev/null &
}

end=$(($(date +%s) + DEADLINE_S))
ask_with_the_request_in_a_regular_file
pid=$!

while [ "$(date +%s)" -lt "$end" ]; do
  if grep -q '"control_response"' "$out" 2>/dev/null; then break; fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.2
done
kill "$pid" 2>/dev/null
wait "$pid" 2>/dev/null

status=$NO_REPLY
if grep -m1 '"control_response"' "$out"; then status=0; fi
exit "$status"
