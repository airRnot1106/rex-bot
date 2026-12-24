#!/usr/bin/env bash
# A report as the pane draws it: cards, Markdown, and scrolling through a long one.
. "$(dirname "$0")/lib.sh"

"$C" select "Card Bot"
passes "a report starts at its first line" "$C" wait FIRST-CARD
check "a badge, a link and the hint that more follows show" yyy "$(shown 'from the log' '↗ app #12' 続きあり)"
# A tile is drawn as its number above its label
check "the number tiles show" "2 5 / new known" "$("$C" screen | grep -B1 -E 'new +.*known' | grep -oE '[0-9]+|new|known' | paste -sd' ' - | sed 's/ new/ \/ new/')"
check "neither the source nor the end of the report shows" nnn "$(shown json-render '{' END-OF-REPORT)"
"$C" proof cards >/dev/null

press() {
	"$C" key "$1"
	sleep 0.5
}
item() { "$C" screen | grep -oE 'item [0-9]+' | head -1 | cut -d' ' -f2; }
presses=0
until [ "$(shown END-OF-REPORT)" = y ] || [ "$presses" = 30 ]; do
	press shift+j
	presses=$((presses + 1))
done
check "shift+j reaches the end, where nothing more follows" yn "$(shown END-OF-REPORT 続きあり)"
for _ in $(seq "$presses"); do press shift+k; done
check "shift+k goes back to the start" y "$(shown FIRST-CARD)"

# Far enough down that the first line on the screen is an item of the long list
until [ "$(item)" -gt 1 ] 2>/dev/null || [ "$((presses -= 1))" -lt 0 ]; do press shift+j; done
at=$(item)
press shift+j
quarter=$(($(item) - at))
at=$(item)
press pagedown
half=$(($(item) - at))
# Both distances are rounded down to whole lines
check "page down goes twice as far as shift+j ($quarter and $half lines)" yes \
	"$([ "$quarter" -gt 0 ] && [ "$half" -ge $((2 * quarter)) ] && [ "$half" -le $((2 * quarter + 1)) ] && echo yes)"
press pageup
check "page up goes as far back" "$at" "$(item)"

"$C" select "Text Bot"
passes "a report in Markdown shows" "$C" wait HEADING
# shellcheck disable=SC2016
check "its markers do not" nnn "$(shown '##' '**' '`')"
"$C" proof markdown >/dev/null
check "a link keeps its address" 1 "$("$C" rex capture -b "$("$C" pane)" --format html | grep -c 'https://example.com/1')"
check "the instructions of a run are left out" "n 0" \
	"$(shown INSTRUCTIONS-NOT-SHOWN) $("$C" bot thread hermes:beta | grep -c INSTRUCTIONS-NOT-SHOWN)"
exit "$failed"
