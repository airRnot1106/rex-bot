---
name: verify-rex-bot
description: Drives rex-bot, the Bots pane of Rex, in a throwaway Rex with made-up bots, and proves what it does with screens, stored state and an execution journal. Use after a change to lua/, src/, format.md or the package in flake.nix, and before saying that such a change works.
---

# Verify rex-bot

rex-bot is a block in the Rex terminal app: a list of bots on the left, the open bot's conversation or approval card on the right, driven with keys. `src/cli.ts` reads the bots from Hermes and keeps approvals and replies. `setup`, in `lua/rex-bot/init.lua`, declares the pane, which is `lua/rex-bot/block.lua`, and the action that opens it in a session of its own, with a one-line terminal under it that reports the bots to Rex's activity view.

`nix flake check` covers the parts. This skill covers what a user sees and presses.

All commands go through one script. Run it from the root of the repository:

```bash
C=.claude/skills/verify-rex-bot/bin/control-rex-bot
$C help
```

## Launch

```bash
git add -N .        # Nix does not see files that git does not know
$C start
```

It needs `rex` 1.1, `nix` and `jq` on `PATH`. It builds rex-bot, starts a separate Rex server and a fake Hermes with three bots (`Card Bot`, `Text Bot`, `Paused Bot`), and opens the pane. It is ready when it has printed six `ok` lines and `evidence: FOLDER`.

The instance has its own home folder, `/tmp/rex-bot-verify.*`, and its own socket. Its `init.lua` is written at start and holds only `package.path`, `setup` with `bin` and `merge_tool`, and the binding of Ctrl+B, Ctrl+A. The user's Rex, configuration, bots, approvals and GitHub are out of its reach. One instance runs at a time, and `start` refuses a second one. The running code is the build made at start, so after an edit run `$C stop` and `$C start`.

## Doctor

```bash
$C doctor
```

Six checks, read only: the server is ours, the fake Hermes runs, the plugin runs, the build matches the current source, only the made-up bots are there, the pane shows them. The last one fails when the pane is closed or hangs. Run it before the first drive and after anything surprising. When it fails, stop and start.

## Drive

Read [features/README.md](features/README.md), then the file of each feature your change touches.

```bash
$C select "Text Bot"
$C key r && $C type "why?" && $C key enter
$C wait "ANSWER-TO why?"
$C screen
```

Always drive the pane of this script. Never send keys to the user's own `Bots` session: `y` there merges a real pull request.

`$C start no-merge-tool` leaves `merge_tool` out, to see what a user without one gets.

`$C e2e` runs `e2e/pane.sh`, twelve checks of approvals, on a freshly started instance.

## Evidence

```bash
$C proof NAME
```

It writes `NAME.txt` (the screen), `NAME.html` and, with Chrome, `NAME.png` (its colours), `NAME.snapshot.json` (bots and approvals as stored), `NAME.sessions.txt`, and `NAME.journal.log` (what was executed) to `~/.cache/rex-bot-verify/DATE-TIME/`.

A proof has:

- the screen before and after the key, not the last screen alone
- the effect beside the screen: the state in `snapshot.json`, and for a merge the `effect` line in `journal.log`
- keys as the way in. `bot` and `offer` stand in for a bot, never for the user

Two things are fake, and only these. Hermes is, since a real bot costs money and minutes. The merge tool is: `bin/fake-merge-tool` answers like a real one and writes to the journal instead of merging. So a proof here says nothing about the real merge tool or about a real bot's wording.

## Cleanup

```bash
$C stop
```

It stops the two processes it started, by their pids, and deletes the instance. The evidence stays. Run it after a failed attempt too.
