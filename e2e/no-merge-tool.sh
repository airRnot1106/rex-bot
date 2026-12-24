#!/usr/bin/env bash
# What a user without merge_tool gets. control-rex-bot starts this one with "start no-merge-tool".
. "$(dirname "$0")/lib.sh"

"$C" offer unset-1 >/dev/null
"$C" wait "Merge unset-1?"
sleep 1
"$C" key y
passes "y says that merge_tool is missing" "$C" wait 未設定
check "the card still waits" pending "$(state unset-1)"
check "nothing was executed" no "$([ -e "$journal" ] && echo yes || echo no)"
"$C" proof unset >/dev/null
check "n still rejects it" rejected "$("$C" decide unset-1 n)"
exit "$failed"
