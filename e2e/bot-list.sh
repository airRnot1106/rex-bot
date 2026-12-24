#!/usr/bin/env bash
# The list on the left: its order, the unread counts, and moving through it.
. "$(dirname "$0")/lib.sh"

"$C" proof unread-before >/dev/null
check "bots with an unread report say so" 2 "$("$C" screen | grep -c 新着1)"
check "a bot with nothing new is idle" y "$(shown 待機)"
check "an open pane marks nothing as read" "[1,1,0]" "$(unread)"

first=$(opened)
"$C" key k
sleep 1
check "k on the first bot goes round to the last" "Card Bot,Paused Bot" "$first,$(opened)"
check "a key marks the bot it leaves as read" "[0,1,0]" "$(unread)"
"$C" proof unread-after >/dev/null
passes "j reaches every bot" "$C" select "Text Bot"

"$C" select "Paused Bot"
check "a paused bot has no next run, and says why" yy "$(shown '次回 —' PAUSED-FOR-A-TEST)"

"$C" offer order-1 >/dev/null
passes "a new card opens its bot" "$C" wait "Merge order-1?"
check "a bot with a waiting card comes first" 1 "$("$C" screen | sed -n 3p | grep -c '^!  Text Bot *承認待ち')"
check "the card can be rejected" rejected "$("$C" decide order-1 n)"
exit "$failed"
