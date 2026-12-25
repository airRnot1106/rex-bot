// A merge tool for made-up pull requests, which fails the way it is told to. It keeps the pull
// requests and a log of what it did in a folder of its own, and never reads the store.

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./merge-tool-script.mjs", import.meta.url));

export type Fault =
  | "probe unreadable"
  | "merge offline"
  | "merge garbage"
  | "merge slow"
  | "merge blocked"
  | "merge unconfirmed";

export type PullRequest = { state: "OPEN" | "MERGED"; head: string };
export type ToolStep = { step: "probe" | "merge" | "effect"; number: number; pid: number };

export type MergeTool = {
  env: Record<string, string>;
  /** Each fault holds for every pull request, or for the one whose number follows it. */
  fail: (...faults: (Fault | `${Fault} ${number}`)[]) => void;
  set: (number: number, pullRequest: PullRequest) => void;
  get: (number: number) => PullRequest;
  log: () => ToolStep[];
  effects: (number?: number) => ToolStep[];
  /** Lets a slow merge go on. */
  release: () => void;
};

export function mergeTool(root: string): MergeTool {
  const dir = join(root, "merge-tool");
  mkdirSync(dir, { recursive: true });
  const tool = join(dir, "tool");
  // Not a script that names node itself: a sandbox has no /usr/bin/env
  writeFileSync(tool, `#!/bin/sh\nexec '${process.execPath}' '${SCRIPT}' '${dir}' "$@"\n`);
  chmodSync(tool, 0o755);
  const path = (number: number) => join(dir, `pr-${number}.json`);
  const log = (): ToolStep[] =>
    existsSync(join(dir, "log"))
      ? readFileSync(join(dir, "log"), "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as ToolStep)
      : [];
  return {
    env: { REX_BOT_EXECUTOR: "", REX_BOT_MERGE_TOOL: tool },
    fail: (...faults) => writeFileSync(join(dir, "faults"), faults.join("\n")),
    set: (number, pullRequest) => writeFileSync(path(number), JSON.stringify(pullRequest)),
    get: (number) =>
      existsSync(path(number)) ? (JSON.parse(readFileSync(path(number), "utf8")) as PullRequest) : { state: "OPEN", head: "rev-one" },
    log,
    effects: (number) => log().filter((step) => step.step === "effect" && (number === undefined || step.number === number)),
    release: () => writeFileSync(join(dir, "release"), ""),
  };
}
