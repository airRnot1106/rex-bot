import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { hostname } from "node:os";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { UNKNOWN_START, alive, ownerOf, self, startTime } from "../src/liveness.ts";

describe("owner liveness", () => {
  it("knows its own process is still running", () => {
    const owner = self();
    assert.equal(owner.pid, process.pid);
    assert.equal(alive(owner), true);
  });

  it("sees no process behind a pid that has exited", () => {
    const finished = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
    assert.equal(finished.status, 0);
    assert.equal(startTime(finished.pid as number), null);
    assert.equal(alive({ pid: finished.pid as number, start: self().start, host: hostname() }), false);
  });

  it("treats a pid the kernel handed to someone else as a different owner", (t) => {
    const owner = self();
    if (owner.start === UNKNOWN_START) {
      t.skip("this machine does not report process start times");
      return;
    }
    assert.equal(alive({ ...owner, start: "Thu Jan  1 00:00:00 1970" }), false);
  });

  it("records when a process started, where the machine tells", () => {
    if (startTime(process.pid) === null) return;
    assert.notEqual(self().start, UNKNOWN_START);
    assert.notEqual(ownerOf(process.pid).start, UNKNOWN_START);
  });

  it("goes by the pid alone for an owner whose start was never known", () => {
    assert.equal(alive({ pid: process.pid, start: UNKNOWN_START, host: hostname() }), true);
    // Not ours to signal, and running all the same
    assert.equal(alive({ pid: 1, start: UNKNOWN_START, host: hostname() }), true);
  });

  it("counts an owner as running while anything in its process group is", async () => {
    const leader = spawn("/bin/sh", ["-c", "sleep 30 >/dev/null & echo $!"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
    let printed = "";
    leader.stdout.setEncoding("utf8").on("data", (chunk: string) => (printed += chunk));
    await new Promise((resolve) => leader.once("close", resolve));
    const owner = { pid: leader.pid as number, start: "Thu Jan  1 00:00:00 1970", host: hostname() };
    assert.equal(startTime(owner.pid), null, "the leader itself has ended");
    assert.equal(alive(owner), true);
    process.kill(Number(printed), "SIGKILL");
    for (let i = 0; i < 100 && alive(owner); i++) await sleep(20);
    assert.equal(alive(owner), false);
  });

  it("leaves a request owned by another machine alone", () => {
    assert.equal(alive({ pid: 1, start: "whenever", host: "some-other-machine" }), true);
  });
});
