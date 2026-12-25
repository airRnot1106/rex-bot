// Every sequence of what the owner, a bot, the merge tool and a crash can do, against the
// real store and the real work loop. The pull request is kept here, apart from the store, and
// is what the store has to agree with in the end.
// The search ends by itself: the head moves and the owner is asked again only so many times.
//
//   REX_BOT_EXPLORE_DEPTH=4 node --test test/explore.test.ts     a shorter search

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { type Owner, ownerOf } from "../src/liveness.ts";
import { Store } from "../src/store.ts";
import type { Executor, Outcome, Probe, RequestState, Target } from "../src/types.ts";
import { work } from "../src/work.ts";
import { auditProblems } from "./helpers/invariants.ts";
import { makeRequest } from "./helpers/request.ts";

const DEPTH = Number(process.env["REX_BOT_EXPLORE_DEPTH"] ?? 40);
const LONGEST_CHAIN = 3;
const MOVES = 3;
const BOT = "bot-1";
const CARD = makeRequest({ id: "a", botId: BOT, target: { kind: "pull_request", repo: "example/app", number: 12, revision: "h1" } });
const UNSETTLED: readonly RequestState[] = ["approved", "executing", "unknown"];

const OPS = [
  "approve",
  "reject",
  "work",
  "work, the answer is lost",
  "work, the tool is offline",
  "work, the run is killed",
  "the tool ends",
  "the head moves",
  "probe breaks",
  "probe mends",
  "the bot offers again",
] as const;
type Op = (typeof OPS)[number];

class RunKilled extends Error {}

// The processes that stand in for a merge tool, stopped when the search is over
const standIns = new Set<number>();
after(() => {
  for (const pid of standIns) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
});

class World implements Executor {
  pullRequest: { state: "open" | "done"; revision: string } = { state: "open", revision: "h1" };
  probeBroken = false;
  mode: "answers" | "lost" | "offline" | "killed" = "answers";
  tool: { child: ChildProcess; revision: string } | null = null;
  moves = 1;
  problems: string[] = [];
  #store: Store;

  constructor(store: Store) {
    this.#store = store;
  }

  probe(): Probe {
    return this.probeBroken ? { state: "unreadable", note: "offline" } : { ...this.pullRequest };
  }

  #merge(revision: string): void {
    if (this.pullRequest.state !== "open" || this.pullRequest.revision !== revision) return;
    const requests = this.#store.all();
    const approvedAt = this.#store.audit().filter((row) => row.to === "approved").map((row) => this.#store.get(row.requestId)?.target?.revision);
    if (!approvedAt.includes(revision)) this.problems.push(`merged at ${revision}, which nobody approved`);
    for (const { id, state } of requests) {
      if (state === "rejected" || state === "pending") this.problems.push(`merged while ${id} was ${state}`);
    }
    this.pullRequest = { state: "done", revision };
  }

  run(_key: string, _action: string, target: Target, started: (tool: Owner) => void): Outcome {
    if (this.mode === "offline") return { result: "unknown", note: "offline" };
    if (this.mode === "killed") {
      const child = spawn("sleep", ["600"], { detached: true, stdio: "ignore" });
      standIns.add(child.pid as number);
      started(ownerOf(child.pid as number));
      this.tool = { child, revision: target.revision };
      throw new RunKilled();
    }
    if (this.pullRequest.state === "done") return { result: "refused", note: "PR is MERGED" };
    if (this.pullRequest.revision !== target.revision) return { result: "changed", note: "PR changed after the approval" };
    this.#merge(target.revision);
    return this.mode === "lost" ? { result: "unknown", note: "the result could not be read" } : { result: "done", note: null };
  }

  async toolEnds(): Promise<void> {
    if (this.tool === null) return;
    const { child, revision } = this.tool;
    const gone = new Promise((resolve) => child.once("exit", resolve));
    process.kill(-(child.pid as number), "SIGKILL");
    await gone;
    this.tool = null;
    this.#merge(revision);
  }
}

type Run = { key: string; problems: string[]; tooLong: boolean };

async function play(ops: readonly Op[]): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), "rex-bot-explore-"));
  const store = new Store(dir);
  const world = new World(store);
  let tick = Date.parse("2026-12-24T00:00:00.000Z");
  const now = () => new Date((tick += 1000));
  const at = () => now().toISOString();
  const run = async (mode: World["mode"]) => {
    world.mode = mode;
    try {
      await work(store, world, now);
    } catch (error) {
      if (!(error instanceof RunKilled)) throw error;
    }
  };
  const decide = (to: "approved" | "rejected") => {
    const pending = store.inState("pending")[0];
    if (pending !== undefined) store.transition({ id: pending.id, expected: "pending", to, actor: "owner", at: at() });
  };
  const steps: Record<Op, () => void | Promise<void>> = {
    approve: () => decide("approved"),
    reject: () => decide("rejected"),
    work: () => run("answers"),
    "work, the answer is lost": () => run("lost"),
    "work, the tool is offline": () => run("offline"),
    "work, the run is killed": () => run("killed"),
    "the tool ends": () => world.toolEnds(),
    "the head moves": () => {
      if (world.pullRequest.state === "open" && world.moves < MOVES) world.pullRequest.revision = `h${++world.moves}`;
    },
    "probe breaks": () => void (world.probeBroken = true),
    "probe mends": () => void (world.probeBroken = false),
    "the bot offers again": () => void store.offer(BOT, [{ ...CARD, createdAt: at(), updatedAt: at() }], at()),
  };
  try {
    store.insert(CARD);
    for (const op of ops) await steps[op]();
    const requests = store.all();
    const key = JSON.stringify([
      world.pullRequest,
      world.probeBroken,
      world.tool?.revision ?? null,
      requests.map((request) => [request.id, request.state, request.target?.revision]),
    ]);

    // Everything that was in the way goes away, and then the store has to agree with the pull request
    world.probeBroken = false;
    await world.toolEnds();
    await run("answers");
    await run("answers");
    const settled = store.all();
    const merged = world.pullRequest.state === "done";
    const states = settled.map((request) => `${request.id} ${request.state}`).join(", ");
    for (const { id, state } of settled) {
      if (UNSETTLED.includes(state)) world.problems.push(`${id} stays ${state}`);
    }
    if (merged !== settled.some((request) => request.state === "done")) {
      world.problems.push(`the pull request is ${merged ? "merged" : "open"}, and the store says ${states}`);
    }
    for (const { requestId, problem } of auditProblems(store)) world.problems.push(`${requestId}: ${problem}`);
    return { key, problems: world.problems, tooLong: requests.length > LONGEST_CHAIN };
  } finally {
    await world.toolEnds();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

it(`agrees with the pull request after every sequence of up to ${DEPTH} steps`, { timeout: Infinity }, async (t) => {
  const seen = new Set<string>();
  const found: string[] = [];
  let frontier: Op[][] = [[]];
  let sequences = 0;
  for (let depth = 0; depth <= DEPTH && frontier.length > 0; depth++) {
    const next: Op[][] = [];
    for (const ops of frontier) {
      const { key, problems, tooLong } = await play(ops);
      sequences++;
      if (seen.has(key)) continue;
      seen.add(key);
      // The search is by breadth, so the first sequence that reaches a state is a shortest one
      for (const problem of problems) found.push(`${ops.join(" → ")}: ${problem}`);
      if (!tooLong) for (const op of OPS) next.push([...ops, op]);
    }
    frontier = next;
  }
  t.diagnostic(`${sequences} sequences of up to ${DEPTH} steps, ${seen.size} states, ${frontier.length === 0 ? "all" : "not all"} of them searched to the end`);
  assert.deepEqual(found, []);
});
