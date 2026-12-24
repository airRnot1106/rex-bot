#!/usr/bin/env bash
# Writing to a bot from the pane. The fake Hermes answers after three seconds, and fails on PLEASE-FAIL.
. "$(dirname "$0")/lib.sh"

write() {
	"$C" key r
	"$C" wait に返事 >/dev/null
	"$C" type "$1"
}
messages() { "$C" bot thread hermes:beta | jq -c --arg text "$1" '[.messages[] | select(.text == $text) | .delivery]'; }

"$C" select "Text Bot"
"$C" proof reply-before >/dev/null
write "why?"
"$C" key enter
passes "the bot is at work once the message is sent" "$C" wait 作業中 5
passes "its answer shows" "$C" wait "ANSWER-TO why?"
passes "it is no longer at work" "$C" gone 作業中
check "the message is there once" 1 "$(messages "why?" | jq length)"
"$C" proof reply-after >/dev/null

write "never sent"
"$C" key escape
sleep 1
check "escape sends nothing" "[]" "$(messages "never sent")"

write PLEASE-FAIL
"$C" key enter
passes "a message that may not have arrived says so" "$C" wait 送信失敗
"$C" bot work >/dev/null
sleep 5
check "and is not sent again" '["failed"]' "$(messages PLEASE-FAIL)"
"$C" proof reply-failed >/dev/null
exit "$failed"
