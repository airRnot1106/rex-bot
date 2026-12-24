#!/usr/bin/env bash
# What the one-line terminal under the pane reports to Rex's activity view.
. "$(dirname "$0")/lib.sh"

blocks() { "$C" rex block ls -s Bots --json | jq -r --arg label "$1" '.blocks[] | select(.label == $label) | .block_id'; }
terminals() { blocks "Bots activity" | grep -c .; }
# shellcheck disable=SC2329 # says calls it
line() { "$C" rex capture -b "$(blocks "Bots activity")"; }
# shellcheck disable=SC2329 # passes calls it
says() {
	for _ in {1..45}; do
		line | grep -qF -- "$1" && return
		sleep 1
	done
	line; return 1
}

"$C" close-pane
"$C" open-bots >/dev/null
"$C" offer act-1 >/dev/null
passes "a waiting card is reported as blocked, with its title" "$C" wait-activity \
	'.records[] | select(.state == "blocked" and .kind == "permission" and .msg == "Merge act-1?")'
"$C" proof activity-blocked >/dev/null
"$C" decide act-1 y >/dev/null
passes "and no longer once it is settled" "$C" wait-activity '[.records[] | select(.state == "blocked")] == []'

"$C" select "Text Bot"
"$C" key r
"$C" wait に返事
"$C" type hi
"$C" key enter
passes "a bot that answers is reported as working" "$C" wait-activity '.records[] | select(.state == "working")'
passes "and no longer once it has answered" "$C" wait-activity '[.records[] | select(.state == "working")] == []'

passes "an unread report is reported as done" "$C" wait-activity \
	'.records[] | select(.title == "Card Bot" and .state == "done" and .msg == "新しい報告")'
"$C" select "Card Bot"
"$C" key j
passes "and no longer once it is read" "$C" wait-activity '[.records[] | select(.title == "Card Bot")] == []'

"$C" open-bots >/dev/null
"$C" open-bots >/dev/null
check "opening the bots again adds no terminal" 1 "$(terminals)"
"$C" rex block focus "$(blocks "Bots activity")"
sleep 2
bots=$("$C" rex ls --json | jq -r '.sessions[] | select(.label == "Bots") | .session_id')
check "focus on the terminal goes on to the pane" "$(blocks inbox)" \
	"$("$C" rex api call session.view "$(jq -nc --arg id "$bots" '{session_id: $id}')" | jq -r '.windows[].focused_block_id')"

"$C" offer act-2 >/dev/null
"$C" wait-activity '.records | length > 0'
kill "$("$C" activity | jq -r '.records[0].owner.pid')"
sleep 2
check "the terminal closes when its program is killed" 0 "$(terminals)"
"$C" open-bots >/dev/null
passes "opening the bots brings the records back" "$C" wait-activity '.records[] | select(.msg == "Merge act-2?")'
check "in one terminal" 1 "$(terminals)"

jobs=$home/.hermes/profiles/alpha/cron/jobs.json
chmod 000 "$jobs"
passes "a source that cannot be read is named on the line" says "取得できません hermes: EACCES"
passes "and the records stay" "$C" wait-activity '.records[] | select(.msg == "Merge act-2?")' 1
chmod 644 "$jobs"
passes "the line is back once it can be read" says "送っています"

# The second time, the program comes back from a terminal that was itself restored
for time in first second; do
	# A restart within a second or so of the terminal's start leaves a shell in it
	sleep 5
	"$C" restart
	passes "the records are back after the $time restart of the server" "$C" wait-activity '.records[] | select(.msg == "Merge act-2?")'
	check "in one terminal after the $time restart" 1 "$(terminals)"
done
exit "$failed"
