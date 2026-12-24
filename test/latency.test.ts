import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { HermesSource } from "../src/hermes.ts";
import { CLI } from "./helpers/cli.ts";
import { harness } from "./helpers/harness.ts";
import { addSession, type Said, writeProfile } from "./helpers/hermes-home.ts";

const RUNS = 30;
const SESSIONS = 200;
const RUN_AT = Date.parse("2026-12-01T00:00:00Z") / 1000;

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number;
}

function time(once: () => void): number {
  const values: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const started = performance.now();
    once();
    values.push(performance.now() - started);
  }
  return median(values);
}

describe("a snapshot of bots with months of conversation", () => {
  it("spends less time reading them than starting Node", (t) => {
    const space = harness();
    for (const profile of ["alpha", "beta", "gamma"]) {
      const db = writeProfile(space.hermesHome, profile);
      const said: Said[] = Array.from({ length: 10 }, (_, i) => ["assistant", `line ${i} `.repeat(100)]);
      db.exec("begin");
      for (let i = 0; i < SESSIONS; i++) addSession(db, `run-${i}`, "cron", RUN_AT + i * 3600, said);
      db.exec("commit");
      db.close();
    }
    const env = { ...process.env, ...space.env };
    const command = time(() => assert.equal(spawnSync(process.execPath, [CLI, "snapshot"], { env }).status, 0));
    const startup = time(() => spawnSync(process.execPath, ["-e", ""], { env }));
    const reading = time(() => new HermesSource(space.hermesHome, () => null).bots(new Date()));
    t.diagnostic(`median: command ${command.toFixed(1)} ms, Node alone ${startup.toFixed(1)} ms, reading ${reading.toFixed(1)} ms`);
    assert.ok(reading < startup, "reading the bots outweighs starting the process");
  });
});
