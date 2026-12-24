import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { InboxRequest, Message, Snapshot, Thread } from "../src/types.ts";
import { CLI } from "./helpers/cli.ts";
import { type Harness, harness } from "./helpers/harness.ts";
import { addSession, profileDir, writeProfile } from "./helpers/hermes-home.ts";
import { makeRequest } from "./helpers/request.ts";

const BOT = "hermes:alpha";
const RUN_AT = Date.parse("2026-12-24T02:00:00Z") / 1000;

function inbox(): Harness {
  const space = harness();
  const db = writeProfile(space.hermesHome, "alpha", { name: "Card Bot" });
  addSession(db, "run", "cron", RUN_AT, [["assistant", "one pull request is ready"]]);
  db.close();
  return space;
}

describe("the rex-bot CLI", () => {
  it("reports the source it read and the requests it holds", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    const snapshot = space.cli("snapshot") as unknown as Snapshot;
    assert.deepEqual(snapshot.sources, [{ id: "hermes", ok: true, error: null }]);
    assert.deepEqual(snapshot.bots.map((bot) => bot.name), ["Card Bot"]);
    assert.deepEqual(snapshot.requests.map((request) => request.id), ["r1"]);
    assert.ok(Date.parse(snapshot.generatedAt) > 0);
  });

  it("holds requests on a machine without Hermes", () => {
    const space = harness();
    space.add(makeRequest({ id: "r1" }));
    const snapshot = space.cli("snapshot") as unknown as Snapshot;
    assert.deepEqual([snapshot.sources, snapshot.bots], [[], []]);
    assert.deepEqual(snapshot.requests.map((request) => request.id), ["r1"]);
  });

  it("still returns stored requests when a bot's schedule cannot be read", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    writeFileSync(join(profileDir(space.hermesHome, "alpha"), "cron", "jobs.json"), "{");
    const snapshot = space.cli("snapshot") as unknown as Snapshot;
    assert.equal(snapshot.sources[0]?.ok, false);
    assert.match(snapshot.sources[0]?.error ?? "", /.+/);
    assert.deepEqual(snapshot.bots, []);
    assert.deepEqual(snapshot.requests.map((request) => request.id), ["r1"]);
  });

  it("marks the source down when the schema is not the one it knows", () => {
    const space = inbox();
    const db = new DatabaseSync(join(profileDir(space.hermesHome, "alpha"), "state.db"));
    db.exec("drop table messages");
    db.close();
    const snapshot = space.cli("snapshot") as unknown as Snapshot;
    assert.equal(snapshot.sources[0]?.ok, false);
    assert.match(snapshot.sources[0]?.error ?? "", /messages/);
  });

  it("puts a reply after the report, and says so when Hermes cannot be reached", async () => {
    const space = inbox();
    const reply = space.cli("reply", BOT, "go ahead")["message"] as Message;
    assert.equal(reply.delivery, "queued");
    const said = () =>
      (space.cli("thread", BOT) as unknown as Thread).messages.map((message) => [message.author, message.text, message.delivery]);
    for (let i = 0; i < 50 && said()[1]?.[2] !== "failed"; i++) await sleep(100);
    assert.deepEqual(said(), [
      ["bot", "one pull request is ready", "sent"],
      ["owner", "go ahead", "failed"],
    ]);
  });

  it("marks a bot read in our store and leaves Hermes's untouched", () => {
    const space = inbox();
    const path = join(profileDir(space.hermesHome, "alpha"), "state.db");
    const before = readFileSync(path);
    const result = space.cli("seen", BOT);
    assert.equal(result["botId"], BOT);
    assert.equal(space.store().seenAt(BOT), result["seenAt"]);
    assert.equal((space.cli("snapshot") as unknown as Snapshot).bots[0]?.unread, 0);
    assert.deepEqual(readFileSync(path), before);
  });

  it("reports where a request stands when the same decision arrives twice", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    const first = space.cli("decide", "r1", "approve")["request"] as InboxRequest;
    const second = space.cli("decide", "r1", "approve")["request"] as InboxRequest;
    assert.equal(first.state, "approved");
    assert.deepEqual(second, first);
  });

  it("names the state that blocks a decision", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    space.cli("decide", "r1", "reject");
    const run = space.raw(["decide", "r1", "approve"]);
    assert.equal(run.status, 1);
    assert.match(String(run.json["error"]), /rejected/);
  });

  it("finishes a question with the answer the owner wrote", () => {
    const space = inbox();
    space.add(makeRequest({ id: "q1", kind: "question", action: null, target: null, options: ["yes", "no"] }));
    const request = space.cli("answer", "q1", "yes, go on")["request"] as InboxRequest;
    assert.equal(request.state, "done");
    assert.equal(request.answer, "yes, go on");
    assert.deepEqual(space.cli("answer", "q1", "something else")["request"], request);
  });

  it("refuses to answer a review", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    const run = space.raw(["answer", "r1", "yes"]);
    assert.equal(run.status, 1);
    assert.match(String(run.json["error"]), /only a question takes an answer/);
  });

  it("reads a request from stdin and ignores a repeat", () => {
    const space = inbox();
    const request = makeRequest({ id: "r1" });
    const first = spawnSync(process.execPath, [CLI, "add", "-"], {
      encoding: "utf8",
      env: { ...process.env, ...space.env },
      input: JSON.stringify(request),
    });
    assert.equal(first.status, 0);
    assert.equal((JSON.parse(first.stdout) as { inserted: boolean }).inserted, true);
    const second = spawnSync(process.execPath, [CLI, "add", "-"], {
      encoding: "utf8",
      env: { ...process.env, ...space.env },
      input: JSON.stringify({ ...request, title: "a different title" }),
    });
    assert.equal((JSON.parse(second.stdout) as { inserted: boolean }).inserted, false);
    const snapshot = space.cli("snapshot") as unknown as Snapshot;
    assert.equal(snapshot.requests[0]?.title, request.title);
  });

  it("rejects a request with no id", () => {
    const space = inbox();
    const run = spawnSync(process.execPath, [CLI, "add", "-"], {
      encoding: "utf8",
      env: { ...process.env, ...space.env },
      input: JSON.stringify({ botId: "bot-1", kind: "review" }),
    });
    assert.equal(run.status, 1);
    assert.match(String((JSON.parse(run.stdout) as { error: string }).error), /needs an id/);
  });

  it("executes an approved request once and then has nothing left to do", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    space.cli("decide", "r1", "approve");
    assert.deepEqual(space.cli("work")["executed"], [{ id: "r1", result: "done", state: "done" }]);
    assert.deepEqual(space.cli("work")["executed"], []);
    assert.equal(space.executor().effects("r1").length, 1);
  });

  it("replaces a request whose target moved with a fresh one at the new revision", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    space.executor().writeTarget(
      { kind: "pull_request", repo: "example/app", number: 12, revision: "rev-two" },
      { state: "open", revision: "rev-two" },
    );
    space.cli("decide", "r1", "approve");
    assert.deepEqual(space.cli("work")["executed"], [{ id: "r1", result: "changed", state: "invalidated" }]);
    const requests = (space.cli("snapshot") as unknown as Snapshot).requests;
    const replacement = requests.find((request) => request.id !== "r1");
    assert.equal(requests.find((request) => request.id === "r1")?.replacedBy, replacement?.id);
    assert.equal(replacement?.state, "pending");
    assert.equal(replacement?.target?.revision, "rev-two");
    assert.equal(space.executor().effects().length, 0);
  });

  it("explains itself when the command is not one it has", () => {
    const space = inbox();
    const run = space.raw(["nonsense"]);
    assert.equal(run.status, 1);
    assert.match(String(run.json["error"]), /unknown command: nonsense/);
  });
});

describe("without a merge tool", () => {
  const WITHOUT = { REX_BOT_EXECUTOR: "", REX_BOT_MERGE_TOOL: "" };

  it("leaves a card waiting when it is approved, and says why", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    const before = space.store().get("r1");
    const run = space.raw(["decide", "r1", "approve"], WITHOUT);
    assert.equal(run.status, 1);
    assert.match(String(run.json["error"]), /merge_tool/);
    space.raw(["work"], WITHOUT);
    assert.deepEqual(space.store().get("r1"), before);
  });

  it("keeps an approved card until a merge tool is set", () => {
    const space = inbox();
    space.add(makeRequest({ id: "approved" }));
    space.cli("decide", "approved", "approve");
    space.raw(["work"], WITHOUT);
    assert.equal(space.store().get("approved")?.state, "approved");
    space.cli("work");
    assert.equal(space.store().get("approved")?.state, "done");
  });

  it("still rejects a card", () => {
    const space = inbox();
    space.add(makeRequest({ id: "r1" }));
    assert.equal(space.raw(["decide", "r1", "reject"], WITHOUT).status, 0);
    assert.equal(space.store().get("r1")?.state, "rejected");
  });
});

it("fails an approved merge when the merge tool is missing, and never says that it is done", () => {
  const space = inbox();
  space.add(makeRequest({ id: "r1" }));
  space.cli("decide", "r1", "approve");
  space.raw(["work"], { REX_BOT_EXECUTOR: "", REX_BOT_MERGE_TOOL: "/nowhere/tool" });
  const { requests } = space.cli("snapshot") as unknown as Snapshot;
  assert.notEqual(requests.find((request) => request.id === "r1")?.state ?? "gone", "done");
});
