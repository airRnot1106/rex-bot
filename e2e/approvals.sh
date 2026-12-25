#!/usr/bin/env bash
# Approving, rejecting and answering with keys, down to what the merge tool executed.
. "$(dirname "$0")/lib.sh"

bot=hermes:gamma
key() { "$C" rex send-key -b "$1" "$2"; }
screen() { "$C" rex capture -b "$1"; }
ask() {
	jq -n --arg i "$1" --arg b "$bot" --arg k "${2:-review}" --argjson n "$RANDOM" --argjson lines "${3:-1}" '{id: $i, botId: $b, kind: $k,
    title: ("e2e " + $i), fields: [range($lines) | {label: "PR", value: "example/app"}],
    options: (if $k == "question" then ["A", "B"] else [] end), action: "merge",
    target: {kind: "pull_request", repo: ("example/" + $i), number: $n, revision: "1111111aaaaaaa"}}' | "$C" bot add - >/dev/null
}
appears() {
	for _ in {1..40}; do
		screen "$1" | grep -qF -- "$2" && return
		sleep 0.25
	done; return 1
}
# A card takes keys 0.8 seconds after it appears
shows() { appears "$1" "$2" && sleep 1; }

a=$("$C" pane)

ask early
appears "$a" "e2e early"
key "$a" y
sleep 0.5
check "a key right after a card appears is ignored, and says so" "pending y" "$(state early) $(shown 直後のため)"
sleep 1
key "$a" n
until_state early rejected

ask long review 40
shows "$a" "e2e long"
key "$a" y
sleep 0.5
check "a card that does not fit in the pane is not approved" "pending yy" "$(state long) $(shown 続きが見えません カード全体が見えるまで)"
key "$a" n
until_state long rejected

ask yes
shows "$a" "e2e yes"
check "a new request takes over the screen" 0 $?
"$C" proof approve-before >/dev/null
key "$a" y
until_state yes "done"
check "y approves and executes" "done" "$(state yes)"
check "one effect" 1 "$(effects yes)"
"$C" proof approve-after >/dev/null

ask no
shows "$a" "e2e no"
key "$a" n
until_state no rejected
check "n rejects" rejected "$(state no)"
check "a rejected request has no effect" 0 "$(effects no)"

ask moved
shows "$a" "e2e moved"
"$C" moved moved
key "$a" y
until_state moved invalidated
check "a target that moved is not touched" "invalidated 0" "$(state moved) $(effects moved)"
shows "$a" "2222222"
check "and is asked again at its new commit" "0 pending" "$? $(state moved~2)"
key "$a" n
until_state moved~2 rejected

ask q question
shows "$a" "e2e q"
key "$a" y
sleep 1
check "y does not settle a question" pending "$(state q)"
key "$a" r
sleep 0.5
"$C" rex send -b "$a" "Bで"
key "$a" enter
until_state q "done"
check "r answers a question" "Bで" "$("$C" bot snapshot | jq -r --arg i q '.requests[] | select(.id == $i) | .answer')"

b=$("$C" rex block new -s work dev.rex-bot.inbox)
key "$b" x
ask two
shows "$a" "e2e two"
shows "$b" "e2e two"
for _ in {1..10}; do
	key "$a" y &
	key "$b" y &
done
wait
until_state two "done"
check "20 keys in two panes make one effect" "done 1" "$(state two) $(effects two)"

ask outlived
shows "$a" "e2e outlived"
slow=$home/.local/state/rex-bot/fake/slow
touch "$slow"
key "$a" y
until_state outlived executing
for _ in {1..40}; do
	grep -q '"phase":"call","target":"example/outlived#' "$journal" && break
	sleep 0.25
done
"$C" rex api call server.plugin_restart '{"name":"rex-bot"}' >/dev/null
sleep 4
key "$a" x
check "a merge that outlives the pane is neither asked about again nor done" "executing 0 n" \
	"$(state outlived) $(effects outlived) $(state 'outlived~2' | grep -q . && echo y || echo n)"
rm "$slow"
until_state outlived "done"
check "and is done once it ends, without a key" "done 1" "$(state outlived) $(effects outlived)"

ask reload
shows "$a" "e2e reload"
before=$(screen "$a")
plugin() { "$C" rex server status | sed -n 's/^plugin: rex-bot: running (pid \([0-9]*\).*/\1/p'; }
old=$(plugin)
"$C" rex api call server.plugin_restart '{"name":"rex-bot"}' >/dev/null
sleep 3
check "the plugin restarted" yes "$([ -n "$(plugin)" ] && [ "$(plugin)" != "$old" ] && echo yes)"
key "$a" x
shows "$a" "e2e reload"
check "the screen is the same after a reload" "$before" "$(screen "$a")"
key "$a" n
until_state reload rejected
exit "$failed"
