import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { MergeExecutor } from "../src/merge-executor.ts";
import { HermesSource } from "../src/hermes.ts";
import type { Snapshot, Thread } from "../src/types.ts";
import { workspace } from "./helpers/cli.ts";
import { harness } from "./helpers/harness.ts";
import { addSession, writeProfile } from "./helpers/hermes-home.ts";
import { makeRequest } from "./helpers/request.ts";

const RUN_AT = Date.parse("2026-12-24T00:10:00Z") / 1000;

function writeHome(home: string, job: object = {}): DatabaseSync {
  const db = writeProfile(home, "beta", { name: "Text Bot", ...job });
  addSession(db, "run", "cron", RUN_AT, [
    ["user", "instructions"],
    ["assistant", "let me look", '[{"id":"call"}]'],
    ["tool", "output"],
    ["assistant", "one PR stopped"],
  ]);
  return db;
}

function source(job: object = {}, seen: string | null = null): { hermes: HermesSource; db: DatabaseSync } {
  const space = workspace();
  after(space.cleanup);
  const db = writeHome(space.root, job);
  after(() => db.close());
  return { hermes: new HermesSource(space.root, () => seen), db };
}

const said = (hermes: HermesSource) => hermes.thread("hermes:beta", 50).map((m) => [m.author, m.text]);

async function api(status = 200, wait = 0): Promise<{ url: string; calls: [string, unknown][] }> {
  const calls: [string, unknown][] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      assert.equal(req.headers.authorization, "Bearer secret");
      calls.push([req.url ?? "", JSON.parse(body)]);
      setTimeout(() => {
        res.statusCode = status;
        res.end(JSON.stringify(status === 200 ? { session: { id: "forked" } } : { error: { message: "no" } }));
      }, req.url?.endsWith("/chat") ? wait : 0);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls };
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((next) => setTimeout(next, 50));
  assert.ok(done(), "timed out");
}

describe("the Hermes source", () => {
  it("shows a scheduled run as its report alone", () => {
    assert.deepEqual(said(source().hermes), [["bot", "one PR stopped"]]);
  });

  it("shows a reply once, although a fork copies what came before it", () => {
    const { hermes, db } = source();
    addSession(db, "fork", "api_server", RUN_AT + 100, [["user", "why?"], ["assistant", "a conflict"]]);
    db.prepare("insert into messages (session_id, role, content, timestamp) values ('fork', 'assistant', 'one PR stopped', ?)").run(RUN_AT + 4);
    assert.deepEqual(said(hermes), [["bot", "one PR stopped"], ["owner", "why?"], ["bot", "a conflict"]]);
  });

  it("leaves out runs with nothing to report", () => {
    const { hermes, db } = source();
    addSession(db, "quiet", "cron", RUN_AT + 100, [["assistant", "[SILENT]"]]);
    assert.deepEqual(said(hermes), [["bot", "one PR stopped"]]);
  });

  it("tells a run that failed and a job that is paused", () => {
    assert.match(source({ last_status: "error", last_error: "no login" }).hermes.thread("hermes:beta", 50).at(-1)?.text ?? "", /no login/);
    const { hermes } = source({ enabled: false, paused_at: "2026-12-24T10:00:00+09:00", paused_reason: "later" });
    assert.match(hermes.thread("hermes:beta", 50).at(-1)?.text ?? "", /later/);
    assert.equal(hermes.bots(new Date())[0]?.nextRunAt, null);
  });

  it("counts what the bot said since it was last looked at", () => {
    const now = new Date("2026-12-24T01:00:00Z");
    assert.equal(source().hermes.bots(now)[0]?.unread, 1);
    assert.equal(source({}, "2026-12-24T00:30:00.000Z").hermes.bots(now)[0]?.unread, 0);
  });

  it("reads no more than the newest 200 messages of a bot", () => {
    const { hermes, db } = source();
    for (let i = 1; i <= 200; i++) addSession(db, `run-${i}`, "cron", RUN_AT + i * 3600, [["assistant", `report ${i}`]]);
    const [bot] = hermes.bots(new Date("2026-12-24T01:00:00Z"));
    assert.equal(bot?.unread, 200);
    assert.equal(bot?.preview, "report 200");
  });

  it("calls a bot working during a run", () => {
    const { hermes, db } = source();
    addSession(db, "live", "cron", RUN_AT + 60, [], null);
    assert.equal(hermes.bots(new Date((RUN_AT + 90) * 1000))[0]?.activity, "working");
  });

  it("calls a bot overdue only once its next run is more than five minutes past", () => {
    const activityOf = (job: object) => source(job).hermes.bots(new Date("2026-12-24T06:00:00Z"))[0]?.activity;
    assert.equal(activityOf({ next_run_at: "2026-12-24T05:50:00Z" }), "overdue");
    assert.equal(activityOf({ next_run_at: "2026-12-24T05:57:00Z" }), "idle");
    assert.equal(activityOf({ next_run_at: "2026-12-24T05:50:00Z", enabled: false }), "idle");
  });

  it("tells the last success only when the last run succeeded", () => {
    const lastSuccess = (job: object) => source(job).hermes.bots(new Date())[0]?.lastSuccessAt;
    assert.equal(lastSuccess({}), "2026-12-24T00:10:30.000Z");
    assert.equal(lastSuccess({ last_status: "error" }), null);
  });

  it("keeps the newest messages when there are too many, oldest first", () => {
    const { hermes, db } = source();
    addSession(db, "fork", "api_server", RUN_AT + 100, [["user", "why?"], ["assistant", "a conflict"]]);
    assert.deepEqual(hermes.thread("hermes:beta", 2).map((m) => m.text), ["why?", "a conflict"]);
  });

  it("refuses a bot it does not have", () => {
    assert.throws(() => source().hermes.thread("hermes:ghost", 50), /no such bot: hermes:ghost/);
    assert.throws(() => source().hermes.thread("ghost", 50), /no such bot: ghost/);
  });

  it("refuses a bot id that leads out of the profiles", () => {
    assert.throws(() => source().hermes.thread("hermes:../../etc", 50), /no such bot/);
  });
});

describe("a reply to a Hermes bot", () => {
  function world(url: string) {
    const space = harness();
    after(() => db.close());
    const db = writeHome(space.hermesHome);
    space.env["REX_BOT_HERMES_API"] = url;
    const cli = (...args: string[]) => space.raw(args, { REX_BOT_HERMES_API: url }).json;
    const replies = () => (cli("thread", "hermes:beta") as unknown as Thread).messages.filter((m) => m.author === "owner").map((m) => m.delivery);
    return { space, db, cli, replies };
  }

  it("goes into a fork of the last run, without holding up the pane", async () => {
    const hermes = await api(200, 1500);
    const { cli, replies } = world(hermes.url);
    cli("reply", "hermes:beta", "why?");
    await until(() => hermes.calls.length === 2);
    assert.deepEqual(replies(), ["sending"]);
    const bots = (cli("snapshot") as unknown as Snapshot).bots;
    assert.equal(bots[0]?.activity, "working");
    await new Promise((next) => setTimeout(next, 2500));
    assert.deepEqual(replies(), []);
    assert.deepEqual(hermes.calls, [
      ["/p/beta/api/sessions/run/fork", {}],
      ["/p/beta/api/sessions/forked/chat", { message: "why?" }],
    ]);
  });

  it("goes on in a conversation that was already forked", async () => {
    const hermes = await api();
    const { cli, db } = world(hermes.url);
    addSession(db, "fork", "api_server", RUN_AT + 100, [["user", "why?"], ["assistant", "a conflict"]]);
    cli("reply", "hermes:beta", "thanks");
    await until(() => hermes.calls.length === 1);
    assert.equal(hermes.calls[0]?.[0], "/p/beta/api/sessions/fork/chat");
  });

  it("is marked as failed and not sent again when Hermes refuses it", async () => {
    const hermes = await api(500);
    const { cli, replies } = world(hermes.url);
    cli("reply", "hermes:beta", "why?");
    await until(() => hermes.calls.length === 1);
    await new Promise((next) => setTimeout(next, 500));
    assert.deepEqual(replies(), ["failed"]);
    cli("work");
    await new Promise((next) => setTimeout(next, 500));
    assert.equal(hermes.calls.length, 1);
  });

  it("is taken by one sender at a time, in order", () => {
    const store = harness().store();
    const now = new Date();
    store.addReply("a", "hermes:beta", "first", now.toISOString());
    store.addReply("b", "hermes:beta", "second", new Date(now.getTime() + 1).toISOString());
    assert.equal(store.claimReply("hermes:beta", now)?.id, "a");
    assert.equal(store.claimReply("hermes:beta", now), null);
    store.settleReply("a", "sent");
    assert.equal(store.claimReply("hermes:beta", now)?.id, "b");
  });
});

describe("what a bot offers for approval", () => {
  it("adds new requests, withdraws stale ones, and does not ask again about a rejected one", () => {
    const store = harness().store();
    const at = "2026-12-24T00:00:00.000Z";
    const [a, b, c] = ["a", "b", "c"].map((id) => makeRequest({ id, botId: "keeper" })) as [ReturnType<typeof makeRequest>, ReturnType<typeof makeRequest>, ReturnType<typeof makeRequest>];
    store.insert(makeRequest({ id: "other", botId: "someone else" }));
    assert.deepEqual(store.offer("keeper", [a, b], at), { added: ["a", "b"], withdrawn: [] });
    store.transition({ id: "b", expected: "pending", to: "rejected", actor: "test", at });
    assert.deepEqual(store.offer("keeper", [b, c], at), { added: ["c"], withdrawn: ["a"] });
    assert.deepEqual(store.all().map((r) => [r.id, r.state]).sort(), [["a", "invalidated"], ["b", "rejected"], ["c", "pending"], ["other", "pending"]]);
  });

  it("keeps the card that asks again about a target that moved, for as long as the bot offers the first card", () => {
    const store = harness().store();
    const at = "2026-12-24T00:00:00.000Z";
    const a = makeRequest({ id: "a", botId: "keeper" });
    const again = { ...a, id: "a~2" };
    store.offer("keeper", [a], at);
    store.transition({ id: "a", expected: "pending", to: "invalidated", actor: "test", at, patch: { replacedBy: "a~2" }, alsoInsert: again });

    assert.deepEqual(store.offer("keeper", [a], at), { added: [], withdrawn: [] });
    assert.equal(store.get("a~2")?.state, "pending");

    assert.deepEqual(store.offer("keeper", [], at), { added: [], withdrawn: ["a~2"] });
    assert.equal(store.get("a~2")?.state, "invalidated");
  });
});

describe("the merge executor", () => {
  function executor(printed: object): MergeExecutor {
    const space = workspace();
    after(space.cleanup);
    mkdirSync(space.root, { recursive: true });
    const tool = join(space.root, "tool");
    writeFileSync(tool, `#!/bin/sh\ncat <<'X'\n${JSON.stringify(printed)}\nX\n`);
    chmodSync(tool, 0o755);
    return new MergeExecutor(tool);
  }
  const target = { kind: "pull_request" as const, repo: "o/r", number: 1, revision: "abc" };

  const run = (printed: object, action = "merge") => executor(printed).run("k", action, target, () => {});

  it("reports a merge, a PR that moved, and a refusal", async () => {
    assert.equal((await run({ merged: true })).result, "done");
    assert.equal((await run({ merged: false, refused: ["PR changed after the approval"] })).result, "changed");
    assert.deepEqual(await run({ merged: false, refused: ["conflict"] }), { result: "refused", note: "conflict" });
  });

  it("does not take an answer without a verdict for a refusal", async () => {
    assert.deepEqual(await run({ errors: ["offline"] }), { result: "unknown", note: "offline" });
    assert.equal((await run({ merged: false })).result, "unknown");
    assert.equal((await run([])).result, "unknown");
  });

  it("has refused when the tool cannot be started", async () => {
    const outcome = await new MergeExecutor("/no/such/tool").run("k", "merge", target, () => {});
    assert.equal(outcome.result, "refused");
  });

  it("does nothing but merge", async () => {
    assert.equal((await run({ merged: true }, "close")).result, "refused");
  });

  it("reads where a PR stands", () => {
    assert.deepEqual(executor({ state: "MERGED", head: "abc" }).probe(target), { state: "done", revision: "abc" });
    assert.deepEqual(executor({ errors: ["offline"] }).probe(target), { state: "unreadable", note: "offline" });
  });
});
