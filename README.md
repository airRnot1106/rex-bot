# rex-bot

Your [Hermes](https://hermesagent.com) bots in a pane of [Rex](https://www.superlogical.com/rex), the terminal by Superlogical: what they reported, what they are doing, and what waits for your approval.

A bot that wants to merge a pull request puts a card in the pane. You read it and press `y` or `n`. The merge runs once at most, and only on the commit that the card showed. If the pull request was updated in the meantime, you are asked again.

The pane is in Japanese.

## Quick start

You need Rex 1.1, [Nix](https://nixos.org/) with flakes, and Hermes in `~/.hermes`.

### 1. Build it

In a clone of this repository:

```sh
nix build .#rex-bot -o result
```

As a flake input, the package is `packages.<system>.rex-bot`. The command is in its `bin/`, the plugin in its `share/rex-bot/lua/`.

### 2. Add it to `~/.config/rex/init.lua`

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

Run `rex config reload`, then press Ctrl+B, Ctrl+A. The bots open in a session of their own, first in the list. The one-line terminal under the pane reports their status to Rex's activity view.

| Key | What it does |
|---|---|
| `j`, `k` | open the next or previous bot |
| `J`, `K`, Page Down, Page Up | scroll |
| `y`, `n` | approve or reject the card, starting 0.8 seconds after it appears |
| `r` | write to the bot, or answer its question |

## Options

Passed to `setup { ... }`.

| Option | Description |
|---|---|
| `bin` | The `rex-bot` command, as a full path. Required |
| `merge_tool` | The command that merges what you approve, as a full path. Optional. While it is unset, `n` rejects a card, and `y` leaves it waiting and says that `merge_tool` is unset |

A missing file, a relative path, or a misspelled option stops the configuration with a message that starts with `rex-bot: setup:`. `rex config check` prints it. On a reload, Rex keeps the previous configuration.

The activity terminal keeps the command it was started with, and after a restart of the Rex server it comes back as a plain shell. After either change, close it and open the bots again.

### The merge tool

`merge_tool` is a command that you write. It prints JSON:

| Call | Answer |
|---|---|
| `TOOL probe OWNER/NAME NUMBER` | `{"state": "OPEN", "head": COMMIT}`, where `state` is `MERGED` once it is merged. `{"errors": [TEXT]}` if it can't tell |
| `TOOL merge OWNER/NAME NUMBER COMMIT` | `{"merged": true}`, or `{"merged": false, "refused": [TEXT]}` |

`merge` must refuse when the pull request is no longer at `COMMIT`, and include `PR changed after the approval` in the `refused` list. You are then asked again at the new commit.

## Public interface

The `offer` command, the card format, and `format.md` are stable, and `test/contract.test.ts` checks them. The other commands and the store in `~/.local/state/rex-bot` are internal and may change.

### `rex-bot offer BOT FILE`

Sets the cards of a bot that wait for approval. `BOT` is `hermes:` followed by the name of its Hermes profile. `FILE` holds a JSON list of cards, and `-` reads it from stdin. You are asked about each `id` once. A waiting card that is missing from the list is withdrawn, so provide the whole list each time.

It prints `{"added": [ID], "withdrawn": [ID]}`. When a card is invalid, it prints `{"error": TEXT}`, exits with 1, and changes nothing.

### The card

| Key | | Description |
|---|---|---|
| `id` | required | Tells cards apart. Put the commit in it, so that a new commit makes a new card |
| `kind` | required | `review`, approved or rejected, or `question`, answered in words |
| `title` | required | What is asked |
| `action` | review | `merge` |
| `target` | review | `{"kind": "pull_request", "repo": "OWNER/NAME", "number": 12, "revision": COMMIT}` |
| `fields` | optional | What to show below the title, as a list of `{"label": TEXT, "value": TEXT}` |
| `options` | optional | The answers a question suggests, as a list of texts |

[test/fixtures/cards.json](test/fixtures/cards.json) holds two example cards.

### `format.md`

[format.md](format.md), in the package as `share/rex-bot/format.md`, tells a bot how to write a report that the pane draws as cards. Put it at the end of the bot's instructions.

## Requirements

- Rex 1.1 or later, tested with 1.1.0-preview.2 on macOS. Linux is untested
- Hermes, with its API server on `127.0.0.1:8642` for replies. `API_SERVER_KEY` is read from each profile's `.env`

## Development

`nix develop` has the tools, and CI runs `nix flake check`. To check what a user sees and presses, use the skill in [.claude/skills/verify-rex-bot](.claude/skills/verify-rex-bot/SKILL.md), in a throwaway Rex with made-up bots.
