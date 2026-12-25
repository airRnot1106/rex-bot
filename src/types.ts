import type { Owner } from "./liveness.ts";

export type RequestState =
  | "pending"
  | "approved"
  | "rejected"
  | "executing"
  | "done"
  | "failed"
  | "invalidated"
  | "unknown";

export const transitions: Record<RequestState, readonly RequestState[]> = {
  pending: ["approved", "rejected", "done", "invalidated"],
  approved: ["executing", "invalidated"],
  rejected: [],
  executing: ["done", "failed", "invalidated", "unknown"],
  done: [],
  failed: [],
  invalidated: [],
  unknown: ["done", "invalidated"],
};

export type Target = { kind: "pull_request"; repo: string; number: number; revision: string };

export type InboxRequest = {
  id: string;
  botId: string;
  kind: "review" | "question";
  title: string;
  fields: { label: string; value: string }[];
  options: string[];
  action: string | null;
  target: Target | null;
  state: RequestState;
  answer: string | null;
  note: string | null;
  replacedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Bot = {
  id: string;
  name: string;
  activity: "working" | "idle" | "overdue";
  lastSuccessAt: string | null;
  nextRunAt: string | null;
  unread: number;
  preview: string;
};

export type Source = { id: string; ok: boolean; error: string | null };

export type Snapshot = {
  generatedAt: string;
  watch: string[];
  sources: Source[];
  bots: Bot[];
  requests: InboxRequest[];
};

export type Message = { id: string; author: "owner" | "bot" | "system"; text: string; at: string; delivery: "sent" | "queued" | "sending" | "failed" };
export type Thread = { botId: string; messages: Message[] };

export type Probe = { state: "open" | "done"; revision: string } | { state: "unreadable"; note: string };

// "refused" is an answer: the target was looked at and left alone. "unknown" is no answer, and the
// action may have landed.
export type Outcome = { result: "done" | "changed" | "refused" | "unknown"; note: string | null };

export interface Executor {
  probe(target: Target): Probe;
  /** Calls started with the process that acts, once there is one that may outlive the caller. */
  run(key: string, action: string, target: Target, started: (tool: Owner) => void): Outcome | Promise<Outcome>;
}
