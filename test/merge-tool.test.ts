import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { self } from "../src/liveness.ts";
import { MergeExecutor } from "../src/merge-executor.ts";
import { Store } from "../src/store.ts";
import type { Executor, Target } from "../src/types.ts";
import { work as runWork } from "../src/work.ts";
import { CLI } from "./helpers/cli.ts";
import { type Harness, harness } from "./helpers/harness.ts";
import { auditProblems } from "./helpers/invariants.ts";
import { type MergeTool, mergeTool } from "./helpers/merge-tool.ts";
import { makeRequest } from "./helpers/request.ts";

const AT = "2026-12-24T00:00:00.000Z";

function pullRequest(number: number): Target {
  return { kind: "pull_request", repo: "example/app", number, revision: "rev-one" };
}

function world(): { space: Harness; tool: MergeTool; work: () => number | null; states: () => string[] } {
  const space = harness();
  const tool = mergeTool(space.root);
  const store = space.store();
  return {
    space,
    tool,
    work: () => space.raw(["work"], tool.env).status,
    states: () => store.all().map((request) => `${request.id} ${request.state}`),
  };
}

function approved(space: Harness, id: string, number: number): void {
  space.add(makeRequest({ id, target: pullRequest(number) }));
  space.cli("decide", id, "approve");
}

async function until(what: string, holds: () => boolean): Promise<void> {
  for (let i = 0; i < 250 && !holds(); i++) await sleep(20);
  assert.ok(holds(), `timed out before ${what}`);
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("a merge tool that cannot say what happened", () => {
  it("has merged when only the confirmation was lost", () => {
    const { space, tool, work, states } = world();
    approved(space, "r1", 12);
    tool.fail("merge unconfirmed");
    work();
    assert.equal(tool.get(12).state, "MERGED");
    assert.deepEqual(states(), ["r1 done"]);
    assert.deepEqual(auditProblems(space.store()), []);
  });

  it("is asked where the pull request stands until it can tell, and then the owner is asked again", () => {
    const { space, tool, work, states } = world();
    approved(space, "r1", 12);
    tool.fail("merge offline", "probe unreadable");
    work();
    work();
    assert.deepEqual(states(), ["r1 unknown"]);
    tool.fail();
    work();
    assert.deepEqual(states(), ["r1 invalidated", "r1~2 pending"]);
    assert.equal(tool.effects().length, 0);
    assert.deepEqual(auditProblems(space.store()), []);
  });

  it("does not keep the other approvals from being merged", () => {
    const { space, tool, work, states } = world();
    approved(space, "r1", 12);
    space.raw(["work"], { ...tool.env, REX_BOT_CRASH_AT: "after-claim" });
    approved(space, "r2", 13);
    tool.fail("probe unreadable 12");
    assert.equal(work(), 0);
    assert.deepEqual(states(), ["r1 unknown", "r2 done"]);
    assert.equal(tool.get(13).state, "MERGED");
  });

  it("is not taken to have failed when it saw the pull request move and that cannot be checked", () => {
    const { space, tool, work, states } = world();
    approved(space, "r1", 12);
    tool.set(12, { state: "OPEN", head: "rev-two" });
    tool.fail("probe unreadable");
    work();
    assert.deepEqual(states(), ["r1 unknown"]);
    tool.fail();
    work();
    assert.deepEqual(states(), ["r1 invalidated", "r1~2 pending"]);
    assert.equal(space.store().get("r1~2")?.target?.revision, "rev-two");
  });

  it("does not stop the run when it prints something that is not JSON", () => {
    const { space, tool, work, states } = world();
    approved(space, "r1", 12);
    approved(space, "r2", 13);
    tool.fail("merge garbage 12");
    assert.equal(work(), 0);
    assert.deepEqual(states(), ["r1 invalidated", "r2 done", "r1~2 pending"]);
    assert.equal(tool.effects(12).length, 0);
  });
});

describe("a merge tool that refuses", () => {
  it("leaves the request failed, with the reason", () => {
    const { space, tool, work } = world();
    approved(space, "r1", 12);
    tool.fail("merge blocked");
    work();
    const request = space.store().get("r1");
    assert.deepEqual([request?.state, request?.note], ["failed", "checks failed"]);
    assert.equal(tool.get(12).state, "OPEN");
  });

  it("keeps the reason when another run starts while the refusal is checked", async () => {
    const { space, tool, work } = world();
    approved(space, "r1", 12);
    tool.fail("merge blocked");
    class Polled extends MergeExecutor {
      override probe(target: Target) {
        // The pane starts a work of its own every few seconds
        work();
        return super.probe(target);
      }
    }
    const store = space.store();
    await runWork(store, new Polled(tool.env.REX_BOT_MERGE_TOOL as string), () => new Date(AT));
    const request = store.get("r1");
    assert.deepEqual([request?.state, request?.note], ["failed", "checks failed"]);
    assert.deepEqual(store.all().map((each) => each.id), ["r1"]);
  });

  it("has nothing left to merge when the pull request was merged elsewhere", () => {
    const { space, tool, work, states } = world();
    approved(space, "r1", 12);
    tool.set(12, { state: "MERGED", head: "rev-one" });
    work();
    assert.deepEqual(states(), ["r1 done"]);
    assert.equal(tool.effects().length, 0);
  });
});

describe("a merge tool that cannot be started", () => {
  it("has merged nothing, so the request has failed", () => {
    const { space } = world();
    approved(space, "r1", 12);
    space.raw(["work"], { REX_BOT_EXECUTOR: "", REX_BOT_MERGE_TOOL: `${space.root}/no-such-tool` });
    const request = space.store().get("r1");
    assert.equal(request?.state, "failed");
    assert.match(request?.note ?? "", /did not start/);
  });
});

describe("a request that another run claimed first", () => {
  it("is left to that run", async () => {
    const { space } = world();
    approved(space, "r1", 12);
    const other = space.store();
    class Late extends Store {
      override nextApproved(): string | null {
        const id = super.nextApproved();
        if (id !== null) other.transition({ id, expected: "approved", to: "executing", actor: "work/claim", at: AT, patch: { owner: self() } });
        return id;
      }
    }
    const late = new Late(space.stateDir);
    let runs = 0;
    const executor: Executor = {
      probe: () => ({ state: "open", revision: "rev-one" }),
      run: () => {
        runs++;
        return { result: "done", note: null };
      },
    };
    const report = await runWork(late, executor, () => new Date(AT));
    late.close();
    assert.equal(runs, 0);
    assert.deepEqual(report.executed, []);
    assert.equal(other.get("r1")?.state, "executing");
  });
});

describe("a merge tool that outlives the run that started it", () => {
  it("is not asked about again, nor is the owner, until it has ended", async () => {
    const { space, tool, work, states } = world();
    approved(space, "r1", 12);
    tool.fail("merge slow");
    // Rex stops a command together with its process group
    const run = spawn(process.execPath, [CLI, "work"], { env: { ...process.env, ...space.env, ...tool.env }, stdio: "ignore", detached: true });
    after(() => {
      try {
        process.kill(-(run.pid as number), "SIGKILL");
      } catch {
        // already gone
      }
    });
    await until("the tool starts to merge", () => tool.log().some((step) => step.step === "merge"));
    const merging = tool.log().find((step) => step.step === "merge")?.pid as number;
    const gone = new Promise((resolve) => run.on("exit", resolve));
    process.kill(-(run.pid as number), "SIGKILL");
    await gone;
    assert.ok(running(merging), "the merge tool should have outlived the run");

    work();
    assert.deepEqual(states(), ["r1 executing"], "while the tool is still at work");

    tool.release();
    await until("the tool ends", () => !running(merging));
    work();
    assert.deepEqual(states(), ["r1 done"]);
    assert.equal(tool.effects(12).length, 1);
    assert.deepEqual(auditProblems(space.store()), []);
  });
});
