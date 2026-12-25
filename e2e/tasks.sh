#!/usr/bin/env bash
# Work a bot leaves to its owner: t and its number open a session in a worktree of the task's branch.
. "$(dirname "$0")/lib.sh"

g() { git -C "$1" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "${@:2}"; }
app=$home/repos/example/app
mkdir -p "$app" "$home/origin.git"
g "$home/origin.git" init -q --bare -b main
g "$app" init -q -b main
echo one >"$app/a.txt"
g "$app" add . && g "$app" commit -q -m one
g "$app" remote add origin "$home/origin.git"
g "$app" push -q -u origin main && g "$app" remote set-head origin main
# A branch that only the remote has, as the branch of a pull request is
g "$app" switch -q -c fix/thing && echo two >"$app/a.txt" && g "$app" commit -q -am two
pushed=$(g "$app" rev-parse HEAD)
g "$app" push -q origin fix/thing && g "$app" switch -q main && g "$app" branch -q -D fix/thing

sessions() { "$C" rex ls | tail -n +2 | wc -l | tr -d ' '; }
ask_for() {
	"$C" select "Text Bot"
	"$C" key r && "$C" type "TASK $1" && "$C" key enter
}

"$C" select "Text Bot"
check "a report without a task offers no key for one" n "$(shown '着手')"
before=$(sessions)
"$C" key t
sleep 1
check "and t does nothing there" "$before" "$(sessions)"

ask_for "fix/thing bot/new"
passes "a task shows in the report" "$C" wait "着手 2"
check "with its number, its repository and branch, and the key" yyy "$(shown '着手 1' 'example/app  fix/thing' 't 着手')"
# shellcheck disable=SC2016 # the text is meant to reach the screen as it is
check "its text is shown as written" y "$(shown '$(touch pwned)')"
"$C" proof task-before >/dev/null

"$C" key t && "$C" key escape
sleep 1
check "t without a number starts nothing" "$before no" "$(sessions) $([ -e "$home/worktrees" ] && echo yes || echo no)"

"$C" key t && "$C" type 1 && "$C" key enter
passes "t and the number say where the work is" "$C" wait "着手しました"
tree=$home/worktrees/example/app/fix-thing
check "a session was opened" "$((before + 1))" "$(sessions)"
check "named after the repository and the branch" 1 "$("$C" rex ls | grep -c 'example/app fix/thing')"
for _ in {1..40}; do
	if [ -s "$home/agent.log" ]; then break; fi
	sleep 0.25
done
check "the program runs in the worktree, on the branch of the pull request" "$tree fix/thing" "$(sed -n 1,2p "$home/agent.log" | paste -sd' ' -)"
check "at the commit that was pushed" "$pushed" "$(g "$tree" rev-parse HEAD)"
# shellcheck disable=SC2016
check "its last word is the text of the task, unchanged" 'word: --flag|word: Reply to the thread.|$(touch pwned) `touch pwned` '"'quoted'"' "double"' "$(sed -n '3,$p' "$home/agent.log" | paste -sd'|' -)"
check "and nothing in the text was run" "" "$(find "$home" -name pwned)"
"$C" proof task-after >/dev/null

"$C" key t && "$C" type 2 && "$C" key enter
for _ in {1..40}; do
	if [ -e "$home/worktrees/example/app/bot-new/.git" ]; then break; fi
	sleep 0.25
done
passes "a branch that no one has starts from the default branch" test "$(g "$home/worktrees/example/app/bot-new" rev-parse HEAD 2>/dev/null)" = "$(g "$app" rev-parse origin/main)"

"$C" key t && "$C" type 1 && "$C" key enter
sleep 2
check "the same task again makes no second worktree" 2 "$(g "$app" worktree list | grep -c worktrees/)"

"$C" key t && "$C" type 7 && "$C" key enter
passes "a number that is not there is refused" "$C" wait "着手 7 はありません"

exit "$failed"
