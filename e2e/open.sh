#!/usr/bin/env bash
# The action behind Ctrl+B, Ctrl+A: one session called Bots, first in the list, with the pane and its terminal.
. "$(dirname "$0")/lib.sh"

# The first line of the list is its heading
sessions() { "$C" rex ls | awk 'NR > 1 { print $1 }' | paste -sd, -; }

work=$("$C" rex ls --json | jq -r '.sessions[] | select(.label == "work") | .session_id')
check "an open pane is gone to, wherever it is" "$work" "$("$C" open-bots | jq -r '.client_actions[0].args.session_id')"
check "no session is made for it" work "$(sessions)"

"$C" close-pane
"$C" open-bots >/dev/null
check "without a pane, the session Bots is made and put first" "Bots,work" "$(sessions)"
passes "its pane shows the bots" "$C" wait "Card Bot"

"$C" rex new later -- sleep 9999 >/dev/null
"$C" open-bots >/dev/null
check "opening again makes no second session" 1 "$(sessions | tr , '\n' | grep -c '^Bots$')"
check "and keeps Bots first" Bots "$(sessions | cut -d, -f1)"
check "the session holds the pane and one activity terminal" "Bots activity,inbox" \
	"$("$C" rex block ls -s Bots --json | jq -r '[.blocks[].label] | sort | join(",")')"
"$C" proof open >/dev/null
exit "$failed"
