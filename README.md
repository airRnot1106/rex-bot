# rex-bot

Manage your [Hermes](https://hermesagent.com) bots inside [Rex](https://www.superlogical.com/rex), the terminal by Superlogical: see what they reported, track what they are doing, and review what is waiting for your approval.

![A card that asks to merge a pull request, with the keys to approve or reject it](docs/approval.png)

![A bot's report on a test run, drawn as number tiles and a card](docs/report.png)

## Quick start

Requires Rex 1.1, [Nix](https://nixos.org/) with flakes enabled, and Hermes in `~/.hermes`.

### 1. Build

From a clone of this repository, run:

```sh
nix build .#rex-bot -o result
```

As a flake input, the package is `packages.<system>.rex-bot`. The command is in `bin/`, and the plugin is in `share/rex-bot/lua/`.

### 2. Add to `~/.config/rex/init.lua`

```lua
local rex_bot = "/path/to/result"
local lua = rex_bot .. "/share/rex-bot/lua/"
package.path = lua .. "?.lua;" .. lua .. "?/init.lua;" .. package.path

require("rex-bot").setup {
  bin = rex_bot .. "/bin/rex-bot",
  merge_tool = "/path/to/merge-tool",
}
rex.bind("ctrl+b>ctrl+a", "bots_open")
```

### 3. Open the bots

Run `rex config reload`, then press Ctrl+B, Ctrl+A. The bots open in their own session at the top of the list. The one-line terminal below the pane reports their status to Rex's activity view.

| Key | Description |
|---|---|
| `j`, `k` | Switch to the next or previous bot |
| `J`, `K`, Page Down, Page Up | Scroll |
| `y`, `n` | Approve or reject the card (available 0.8 seconds after it appears) |
| `r` | Message the bot or answer its question |
| `t` | Start a task that the bot's latest report leaves to you. Type its number, and a session opens in a worktree of its branch |

## Options

Pass these to `setup { ... }`.

| Option | Description |
|---|---|
| `bin` | Full path to the `rex-bot` command. Required |
| `merge_tool` | Full path to the command that merges what you approve. Optional. When unset, `n` still rejects the card, while `y` keeps it pending and warns that `merge_tool` is not set |

| `task` | Where and how to start a task. Optional. `{ repos = DIR, worktrees = DIR, command = { PROGRAM, ARGUMENT... } }`. When unset, `t` warns that `task` is not set |

If a file is missing, a path is relative, or an option is misspelled, the configuration fails with a message starting with `rex-bot: setup:`. Run `rex config check` to see it. If a reload fails, Rex keeps the previous configuration.

The activity terminal comes back by itself when the Rex server restarts. It keeps the options it was started with, so after changing an option, close it and reopen the bots.

### Tasks

A bot leaves work to you with a `Task` in its report, which names a repository, a branch and what to do there (see [format.md](format.md)). `t` and the number of the task do the following.

1. Find the repository at `repos/OWNER/NAME` and fetch `origin`.
2. Use the worktree that already holds the branch. Otherwise add one at `worktrees/OWNER/NAME/BRANCH`, with `/` in the branch written as `-`. A branch of `origin` is checked out, and a branch that does not exist is created from the default branch of `origin`.
3. Open a Rex session there. With `command`, the session runs it with the text of the task as its last argument. Without it, the session is a shell.

Characters that draw nothing are removed from the text. A text that starts with `-`, such as a list, gets a line break in front, so that the program does not take it for an option. The rest reaches the program unchanged, and no shell reads it. It is still written by a bot, and a program such as a coding agent acts on it. The pane shows the text that the program gets, so read it before you type the number. Only the tasks of the bot's latest report can be started. An answer in the chat that holds no task leaves them as they are.

### The merge tool

`merge_tool` is a command you provide. It outputs JSON:

| Call | Response |
|---|---|
| `TOOL probe OWNER/NAME NUMBER` | `{"state": "OPEN", "head": COMMIT}`, where `state` becomes `MERGED` once merged. `{"errors": [TEXT]}` if it can't be determined |
| `TOOL merge OWNER/NAME NUMBER COMMIT` | `{"merged": true}`, or `{"merged": false, "refused": [TEXT]}` once it is certain that nothing was merged. `{"errors": [TEXT]}` if it can't be determined |

If the pull request's head is no longer `COMMIT`, `merge` must refuse and include `PR changed after the approval` in the `refused` list. You are then asked again at the new commit.

After any other answer than `{"merged": true}`, and after no answer at all, the pull request is probed: a merged one is recorded as done. When `merge` can't say what happened and the pull request is still open, you are asked again.

`merge` runs in a process group of its own and is never stopped: if Rex stops the command that started it, the card stays in progress until every process of that group has ended, and the pull request is probed then. Give the tool its own time limits.

## Public interface

The `offer` command, the card format, and `format.md` are stable and covered by `test/contract.test.ts`. All other commands and the state directory at `~/.local/state/rex-bot` are internal and subject to change.

### `rex-bot offer BOT FILE`

Sets a bot's pending cards. `BOT` is `hermes:PROFILE`, where `PROFILE` is the name of its Hermes profile. `FILE` contains a JSON array of cards; pass `-` to read from stdin. You are asked about each `id` only once. Any pending card omitted from the array is withdrawn, so pass the entire array every time. A card that asks again about a pull request that moved takes the place of the card it came from: it stays while that card is in the array, and is withdrawn once it is not.

It outputs `{"added": [ID], "withdrawn": [ID]}`. If any card is invalid, it outputs `{"error": TEXT}`, exits with code 1, and makes no changes.

### The card

| Key | | Description |
|---|---|---|
| `id` | required | Identifies the card. Include the commit hash so that a new commit creates a new card |
| `kind` | required | `review` (approved or rejected) or `question` (answered in text) |
| `title` | required | The question shown to the user |
| `action` | review | `merge` |
| `target` | review | `{"kind": "pull_request", "repo": "OWNER/NAME", "number": 12, "revision": COMMIT}` |
| `fields` | optional | Details shown below the title, as an array of `{"label": TEXT, "value": TEXT}` |
| `options` | optional | Suggested answers to a question, as an array of strings |

Each text is shown on one line: line breaks in `title`, `fields` and `options` become spaces.

See [test/fixtures/cards.json](test/fixtures/cards.json) for example cards.

### `format.md`

[format.md](format.md), packaged at `share/rex-bot/format.md`, tells a bot how to format its reports so that the pane can render them as cards. Append it to the bot's instructions.

## Requirements

- Rex 1.1 or later (tested with 1.1.0-preview.2 on macOS; Linux is untested)
- `git` on the `PATH` of the Rex server, to start a task
- Hermes, with its API server running on `127.0.0.1:8642` for replies. `API_SERVER_KEY` is read from each profile's `.env`

## Development

Run `nix develop` for the development environment, and `nix flake check` for the checks that CI runs. To test the pane end to end, use the skill in [.claude/skills/verify-rex-bot](.claude/skills/verify-rex-bot/SKILL.md), which starts a throwaway Rex instance with mock bots.

`test/explore.test.ts` searches the sequences of approvals, crashes and tool failures up to `REX_BOT_EXPLORE_DEPTH` steps, 40 unless set.
