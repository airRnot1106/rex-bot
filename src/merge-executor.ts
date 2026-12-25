import { spawn, spawnSync } from "node:child_process";
import { ownerOf, type Owner } from "./liveness.ts";
import type { Executor, Outcome, Probe, Target } from "./types.ts";

type Result = { merged?: boolean; refused?: string[]; errors?: string[]; state?: string; head?: string };

const CHANGED = "PR changed after the approval";

function parse(stdout: string): Result | null {
  try {
    const result: unknown = JSON.parse(stdout);
    return typeof result === "object" && result !== null ? (result as Result) : null;
  } catch {
    return null;
  }
}

/**
 * The tool that merges is not in this repository. It prints JSON:
 *   TOOL probe OWNER/REPO NUMBER        { state, head }
 *   TOOL merge OWNER/REPO NUMBER HEAD   { merged, refused?, errors? }
 */
function spawnInGroupOfItsOwn(program: string, args: string[]) {
  return spawn(program, args, { detached: true, stdio: ["ignore", "pipe", "ignore"] });
}

export class MergeExecutor implements Executor {
  #tool: string;

  constructor(tool: string) {
    this.#tool = tool;
  }

  probe(target: Target): Probe {
    const run = spawnSync(this.#tool, ["probe", target.repo, String(target.number)], { encoding: "utf8" });
    const { state, head, errors } = parse(run.stdout ?? "") ?? {};
    if (typeof head !== "string") {
      return { state: "unreadable", note: errors?.join(", ") ?? run.error?.message ?? "the PR could not be read" };
    }
    return { state: state === "MERGED" ? "done" : "open", revision: head };
  }

  async run(_key: string, action: string, target: Target, toolStarted: (tool: Owner) => void): Promise<Outcome> {
    if (action !== "merge") return { result: "refused", note: `unknown action: ${action}` };
    const child = spawnInGroupOfItsOwn(this.#tool, ["merge", target.repo, String(target.number), target.revision]);
    if (child.pid === undefined) {
      const error = await new Promise<Error>((resolve) => child.once("error", resolve));
      return { result: "refused", note: `the merge tool did not start: ${error.message}` };
    }
    toolStarted(ownerOf(child.pid));
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    await new Promise((resolve) => child.once("close", resolve));
    const out = parse(stdout);
    if (out?.merged === true) return { result: "done", note: "mergeしました" };
    if (out?.refused?.includes(CHANGED)) return { result: "changed", note: CHANGED };
    if (out?.merged === false && out.refused !== undefined) return { result: "refused", note: out.refused.join(", ") };
    return { result: "unknown", note: out?.errors?.join(", ") ?? "the merge tool did not say what happened" };
  }
}
