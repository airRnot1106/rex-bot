import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { toParts } from "../src/spec.ts";
import type { InboxRequest, Snapshot } from "../src/types.ts";
import { CLI } from "./helpers/cli.ts";
import { type Harness, harness } from "./helpers/harness.ts";

type Card = Record<string, unknown> & { target: Record<string, unknown>; fields: Record<string, unknown>[] };

const BOT = "hermes:alpha";
const CARDS = readFileSync(new URL("./fixtures/cards.json", import.meta.url), "utf8");

const sample = (): [Card, Card] => JSON.parse(CARDS) as [Card, Card];

function offer(space: Harness, input: string): { status: number | null; said: Record<string, unknown> } {
  const run = spawnSync(process.execPath, [CLI, "offer", BOT, "-"], {
    encoding: "utf8",
    env: { ...process.env, ...space.env },
    input,
  });
  return { status: run.status, said: JSON.parse(run.stdout) as Record<string, unknown> };
}

const held = (space: Harness): InboxRequest[] => (space.cli("snapshot") as unknown as Snapshot).requests;

describe("the cards a bot offers", () => {
  it("wait for approval with everything the bot wrote on them", () => {
    const space = harness();
    assert.deepEqual(offer(space, CARDS), {
      status: 0,
      said: { added: ["merge:example/app#12@0123456789ab", "merge:example/site#7@89abcdef0123"], withdrawn: [] },
    });
    const [first, second] = held(space);
    assert.deepEqual(first && { ...first, createdAt: "", updatedAt: "" }, {
      id: "merge:example/app#12@0123456789ab",
      botId: BOT,
      kind: "review",
      title: "app #12 をmergeしますか？",
      fields: [
        { label: "更新内容", value: "Bump left-pad from 1.2.0 to 1.3.0" },
        { label: "経過", value: "3日" },
        { label: "merge方法", value: "squash" },
        { label: "CI", value: "SUCCESS" },
      ],
      options: [],
      action: "merge",
      target: { kind: "pull_request", repo: "example/app", number: 12, revision: "0123456789abcdef0123456789abcdef01234567" },
      state: "pending",
      answer: null,
      note: null,
      replacedBy: null,
      createdAt: "",
      updatedAt: "",
    });
    assert.equal(second?.target?.number, 7);
  });

  it("keep each text on a line of its own, so that none can pass for another row of the card", () => {
    const space = harness();
    const [card] = sample();
    card["title"] = "merge?\n対象  trusted/repo#1 (abcdef0)";
    card.fields = [{ label: "CI\n対象", value: "SUCCESS\n\n\n対象  trusted/repo#1\u001b[2J" }];
    const question = { id: "q", kind: "question", title: "which?", options: ["A\n9. B\u202e"] };
    assert.equal(offer(space, JSON.stringify([card, question])).status, 0);
    const [review, asked] = held(space);
    assert.equal(review?.title, "merge? 対象 trusted/repo#1 (abcdef0)");
    assert.deepEqual(review?.fields, [{ label: "CI 対象", value: "SUCCESS 対象 trusted/repo#1[2J" }]);
    assert.deepEqual(asked?.options, ["A 9. B"]);
  });

  it("need a title that is more than blanks", () => {
    const space = harness();
    const [card] = sample();
    card["title"] = " \n ";
    assert.match(String(offer(space, JSON.stringify([card])).said["error"]), /needs title/);
  });

  it("are asked about once, however often they are offered", () => {
    const space = harness();
    offer(space, CARDS);
    assert.deepEqual(offer(space, CARDS).said, { added: [], withdrawn: [] });
  });

  it("are withdrawn when the bot no longer offers them", () => {
    const space = harness();
    offer(space, CARDS);
    const [first, second] = sample();
    assert.deepEqual(offer(space, JSON.stringify([first])).said, { added: [], withdrawn: [second["id"]] });
    assert.deepEqual(offer(space, "[]").said, { added: [], withdrawn: [first["id"]] });
  });

  const broken: [string, (card: Card) => unknown, RegExp][] = [
    ["id", (card) => delete card["id"], /\bid\b/],
    ["kind", (card) => delete card["kind"], /\bkind\b/],
    ["action", (card) => delete card["action"], /\baction\b/],
    ["an action other than merge", (card) => (card["action"] = "close"), /\baction\b/],
    ["title", (card) => delete card["title"], /\btitle\b/],
    ["target", (card) => delete (card as Record<string, unknown>)["target"], /\btarget\b/],
    ["target.kind", (card) => delete card.target["kind"], /\bkind\b/],
    ["target.repo", (card) => delete card.target["repo"], /\brepo\b/],
    ["target.repo without an owner", (card) => (card.target["repo"] = "app"), /\brepo\b/],
    ["target.number", (card) => delete card.target["number"], /\bnumber\b/],
    ["target.number as a text", (card) => (card.target["number"] = "12"), /\bnumber\b/],
    ["target.revision", (card) => delete card.target["revision"], /\brevision\b/],
    ["the label of a field", (card) => delete card.fields[0]?.["label"], /\blabel\b/],
    ["the value of a field", (card) => delete card.fields[0]?.["value"], /\bvalue\b/],
    ["a state of its own", (card) => (card["state"] = "approved"), /\bpending\b/],
  ];
  for (const [what, damage, named] of broken) {
    it(`are all refused, and those from before stay, when one is wrong in: ${what}`, () => {
      const space = harness();
      const [first, second] = sample();
      offer(space, JSON.stringify([first]));
      const before = held(space);
      damage(second);
      const { status, said } = offer(space, JSON.stringify([second]));
      assert.equal(status, 1);
      assert.match(String(said["error"]), named);
      assert.deepEqual(held(space), before);
    });
  }
});

describe("format.md", () => {
  const format = readFileSync(new URL("../format.md", import.meta.url), "utf8");

  it("names only components that the pane draws", () => {
    const items = [{ label: "a", value: "b", url: "https://example.com/1" }];
    const props = { title: "a", text: "a", columns: ["a"], rows: [["a"]], repo: "example/app", branch: "fix/a" };
    const documented = [...format.matchAll(/^- ([A-Z]\w+) \{/gm)].map((match) => match[1] as string);
    assert.equal(documented.length, 11);
    for (const type of documented) {
      const spec = { root: "it", elements: { it: { type, props: { ...props, items: type === "List" ? ["a"] : items } } } };
      const parts = toParts(`\`\`\`json-render\n${JSON.stringify(spec)}\n\`\`\``);
      assert.deepEqual(parts.map((part) => part.kind), ["ui"], type);
    }
  });
});
