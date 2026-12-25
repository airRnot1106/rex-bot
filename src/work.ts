import { crashIfAsked } from "./crash.ts";
import { self } from "./liveness.ts";
import type { Store } from "./store.ts";
import type { Executor, InboxRequest, Outcome, RequestState, Target } from "./types.ts";

export type WorkReport = {
  reconciled: { id: string; to: RequestState; note: string }[];
  executed: { id: string; result: string; state: RequestState }[];
};

export function replacementId(id: string): string {
  const [, base = id, count = "1"] = /^(.*)~(\d+)$/s.exec(id) ?? [];
  return `${base}~${Number(count) + 1}`;
}

function replacement(request: InboxRequest, revision: string, at: string): InboxRequest | undefined {
  if (request.target === null) return undefined;
  return {
    ...request,
    id: replacementId(request.id),
    target: { ...request.target, revision },
    state: "pending",
    answer: null,
    note: null,
    replacedBy: null,
    createdAt: at,
    updatedAt: at,
  };
}

export async function work(store: Store, executor: Executor, now: () => Date): Promise<WorkReport> {
  const report: WorkReport = { reconciled: [], executed: [] };

  const settle = (id: string, expected: RequestState, to: RequestState, actor: string, note: string | null) =>
    store.transition({ id, expected, to, actor, at: now().toISOString(), patch: { note } }).ok;

  const invalidate = (request: InboxRequest, expected: RequestState, revision: string, note: string) => {
    const at = now().toISOString();
    const next = replacement(request, revision, at);
    return store.transition({
      id: request.id,
      expected,
      to: "invalidated",
      actor: "work/invalidate",
      at,
      patch: { note, replacedBy: next?.id ?? null },
      alsoInsert: next,
    }).ok;
  };

  const conclude = (request: InboxRequest & { target: Target }, outcome: Outcome): RequestState => {
    const { id, target } = request;
    const to = ((): RequestState => {
      if (outcome.result === "done") return "done";
      if (outcome.result === "unknown") return "unknown";
      const probed = executor.probe(target);
      if (outcome.result === "refused") return probed.state === "done" ? "done" : "failed";
      if (probed.state !== "open") return "unknown";
      return invalidate(request, "executing", probed.revision, outcome.note ?? "the target changed") ? "invalidated" : request.state;
    })();
    if (to === "invalidated" || to === request.state) return to;
    return settle(id, "executing", to, "work/execute", outcome.note) ? to : request.state;
  };

  const lookUpRunsWithoutAnAnswer = () => {
    for (const request of store.inState("unknown")) {
      if (request.target === null) {
        const note = "no target to look up";
        if (settle(request.id, "unknown", "invalidated", "work/invalidate", note)) {
          report.reconciled.push({ id: request.id, to: "invalidated", note });
        }
        continue;
      }
      const probed = executor.probe(request.target);
      if (probed.state === "unreadable") continue;
      if (probed.state === "done") {
        const note = "the target is done, so the run had landed";
        if (settle(request.id, "unknown", "done", "work/reconcile", note)) {
          report.reconciled.push({ id: request.id, to: "done", note });
        }
        continue;
      }
      const note = "the run did not land, so a fresh request takes its place";
      if (invalidate(request, "unknown", probed.revision, note)) {
        report.reconciled.push({ id: request.id, to: "invalidated", note });
      }
    }
  };

  const takeBackFromToolThatEnded = (id: string) => store.handOver(id, self());

  for (const request of store.abandoned()) {
    const note = "the owner process is gone, so the result has to be looked up";
    if (settle(request.id, "executing", "unknown", "work/reconcile", note)) {
      report.reconciled.push({ id: request.id, to: "unknown", note });
    }
  }

  const attempted = new Set<string>();
  for (;;) {
    const id = store.nextApproved();
    if (id === null || attempted.has(id)) break;
    attempted.add(id);
    const claim = store.transition({
      id,
      expected: "approved",
      to: "executing",
      actor: "work/claim",
      at: now().toISOString(),
      patch: { owner: self() },
    });
    if (!claim.ok) continue;
    crashIfAsked("after-claim");
    const { action, target } = claim.request;

    if (target === null || action === null) {
      const note = "nothing to execute: the request has no action on a target";
      settle(id, "executing", "failed", "work/execute", note);
      report.executed.push({ id, result: "refused", state: "failed" });
      continue;
    }

    const outcome = await executor.run(id, action, target, (tool) => store.handOver(id, tool));
    takeBackFromToolThatEnded(id);
    crashIfAsked("before-commit");
    report.executed.push({ id, result: outcome.result, state: conclude({ ...claim.request, target }, outcome) });
  }

  lookUpRunsWithoutAnAnswer();

  return report;
}
