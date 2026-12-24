#!/usr/bin/env bash
# Shared by the scripts here, one for each feature of the pane. "control-rex-bot e2e" runs them, each on an
# instance of its own. They reach Rex only through that script, so no key can get to the user's own Rex.
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
C=$here/../.claude/skills/verify-rex-bot/bin/control-rex-bot
home=$("$C" home) || exit 1
journal=$home/.local/state/rex-bot/fake/journal.log
# Every script ends with it
export failed=0

check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else
	echo "FAIL  $1: expected [$2], got [$3]"
	failed=1
fi; }
passes() {
	local name=$1 out
	shift
	if out=$("$@" 2>&1); then echo "ok    $name"; else
		echo "FAIL  $name: $out"
		failed=1
	fi
}
# Prints which of the texts the pane shows, one letter each: y or n
shown() {
	local text screen out=
	screen=$("$C" screen)
	for text in "$@"; do
		if grep -qF -- "$text" <<<"$screen"; then out+=y; else out+=n; fi
	done
	echo "$out"
}
state() { "$C" bot snapshot | jq -r --arg id "$1" '.requests[] | select(.id == $id) | .state'; }
effects() { grep -c "\"phase\":\"effect\",\"target\":\"example/$1#" "$journal" 2>/dev/null; }
until_state() { for _ in {1..40}; do
	[ "$(state "$1")" = "$2" ] && return
	sleep 0.25
done; }
opened() { "$C" screen | sed -n 3p | sed -E 's/.* {2,}([^ ].*[^ ]) *$/\1/'; }
unread() { "$C" bot snapshot | jq -c '[.bots[].unread]'; }
