---
name: verify-rex-bot
description: Drives rex-bot, the Bots pane of Rex, in a throwaway Rex with made-up bots, and proves what it does with screens, stored state and an execution journal. Use after a change to lua/, src/, format.md, e2e/ or the package in flake.nix, and before saying that such a change works.
---

# Verify rex-bot

`nix flake check` covers the parts. This skill covers what a user sees and presses, in a Rex and a home folder made for the run. CI has no Rex, so this runs only here.

```bash
C=.claude/skills/verify-rex-bot/bin/control-rex-bot
$C e2e              # every feature, about two minutes
$C e2e replies      # one of them
$C help             # every command
```

| Feature | Script | What a user does |
|---|---|---|
| Open the bots | `open` | Ctrl+B, Ctrl+A |
| Bot list | `bot-list` | `j`, `k` |
| Reports | `reports` | Shift+J, Shift+K, Page Down, Page Up |
| Replies | `replies` | `r`, Enter, Escape |
| Approvals | `approvals`, `no-merge-tool` | `y`, `n`, and `r` for a question |
| Activity | `activity` | looks at Rex's activity view |
| Tasks | `tasks` | `t`, a number, Enter |

The checks in `e2e/FEATURE.sh` are the list of what each feature does. When a change adds or alters behaviour, add or alter its check there, and see it fail without the change.

## Drive by hand

For what has no check yet, or to find out why one fails:

```bash
$C start            # or: $C start no-merge-tool
$C offer try-1 && $C proof try-before && $C decide try-1 y && $C proof try-after
$C select "Text Bot" && $C key r && $C type "why?" && $C key enter && $C wait "ANSWER-TO why?"
$C stop             # also after a failed attempt
```

The bots are `Card Bot` with a long report made of cards, `Text Bot` with a report in Markdown, and `Paused Bot`. When something surprises you, run `$C doctor`. The instance runs the build made at start, so stop and start it after an edit.

The pane is 80 columns wide and wraps long text, so wait for a short piece of it.

## Safety

Reach Rex only through `$C`. In the user's own `Bots` session, `y` merges a real pull request. Stop a process by a pid that `$C` gave you, never by name, as the user's Rex runs the same programs.

## Report

- Show the screen before and after the key, with the stored state beside it, and for a merge the `effect` line of the journal. `proof` and `e2e` keep them in the evidence folder that `stop` prints.
- `bot` and `offer` stand in for a bot, never for the user. Use keys for what the user does.
- Hermes and the merge tool are fake. A pass says nothing about the real merge tool or a real bot's wording.
- Say what was not reached. This harness has no Rex app, so it cannot show that Ctrl+B and Ctrl+A join into one binding, that the app switches to the session, or how it draws the activity view. The user can check these with one press.
- After a change to colours or layout, look at `cards.png` of the `reports` run. Without the font HackGen Console NF its columns do not line up, so judge alignment by `cards.txt`.
