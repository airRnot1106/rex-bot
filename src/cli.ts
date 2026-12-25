#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CLEAR_ALL, type Report, reports, sequences } from "./activity.ts";
import { parseCard, parseCards } from "./card.ts";
import { MergeExecutor } from "./merge-executor.ts";
import { FakeExecutor } from "./fake-executor.ts";
import { HermesSource, hermesHome } from "./hermes.ts";
import { type Part, toParts } from "./spec.ts";
import { Store } from "./store.ts";
import { type Executor, type InboxRequest, type Message, type RequestState, type Snapshot, type Source, type Thread } from "./types.ts";
import { type Task, anyTaskIn, prepare, tasksOf } from "./task.ts";
import { work } from "./work.ts";

const THREAD_LIMIT = 50;
const POLL_MS = 1000;
const REREAD_MS = 30000;
const STATUS_LINE = "ボットの状態を Rex のアクティビティに送っています";
const TROUBLE_CHARS = 40;

const USAGE = [
  "rex-bot offer BOT FILE|-    set the cards of BOT that wait for approval",
  "",
  "Internal commands, which may change:",
  "  snapshot, thread BOT, seen BOT, decide ID approve|reject, answer ID TEXT,",
  "  reply BOT TEXT, deliver BOT, work, add FILE|-, activity, task BOT NUMBER",
].join("\n");

function stateDir(): string {
  return process.env["REX_BOT_STATE_DIR"] ?? join(homedir(), ".local", "state", "rex-bot");
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function need(value: string | undefined, what: string): string {
  if (value === undefined) throw new Error(`${what} is required\n${USAGE}`);
  return value;
}

function snapshot(store: Store, now: Date): Snapshot {
  const sources: Source[] = [];
  let bots: Snapshot["bots"] = [];
  // The store's own WAL is left out: reading makes and removes it, and what it held then moves inbox.db
  const watch = [join(stateDir(), "inbox.db")];
  if (existsSync(join(hermesHome(), "profiles"))) {
    try {
      const hermes = new HermesSource(hermesHome(), (botId) => store.seenAt(botId));
      const sending = store.sendingBots(now);
      bots = hermes.bots(now).map((bot) => (sending.includes(bot.id) ? { ...bot, activity: "working" as const } : bot));
      watch.push(...hermes.watch());
      sources.push({ id: "hermes", ok: true, error: null });
    } catch (error) {
      sources.push({ id: "hermes", ok: false, error: reason(error) });
    }
  }
  return { generatedAt: now.toISOString(), watch, sources, bots, requests: store.forSnapshot() };
}

function thread(store: Store, botId: string): Thread {
  const said = new HermesSource(hermesHome(), (id) => store.seenAt(id)).thread(botId, THREAD_LIMIT);
  // Hermes writes a message down once it is delivered, which is before the answer is there
  const waiting = store
    .replies(botId)
    .filter((reply) => reply.delivery !== "sent" && !said.some((m) => m.author === "owner" && m.text === reply.text && m.at >= reply.at));
  const messages = [...said, ...waiting].sort((a, b) => a.at.localeCompare(b.at));
  return { botId, messages: messages.slice(-THREAD_LIMIT) };
}

type Drawn = Message & { parts: Part[] };

function tasksOfLatestReportOnly(messages: Drawn[]): Task[] {
  const latest = messages.findLast((message) => message.author === "bot" && (message.scheduled === true || anyTaskIn(message.parts)));
  return latest === undefined ? [] : tasksOf(latest.parts);
}

function threadWithTasks(store: Store, botId: string): { thread: Thread & { messages: Drawn[] }; tasks: Task[] } {
  const drawn = thread(store, botId).messages.map((message) => ({ ...message, parts: toParts(message.text) }));
  return { thread: { botId, messages: drawn }, tasks: tasksOfLatestReportOnly(drawn) };
}

function startTask(store: Store, botId: string, number: string): unknown {
  const repos = process.env["REX_BOT_TASK_REPOS"] ?? "";
  const worktrees = process.env["REX_BOT_TASK_WORKTREES"] ?? "";
  if (repos === "" || worktrees === "") throw new Error("task が未設定のため、着手できません");
  const task = threadWithTasks(store, botId).tasks.find((each) => String(each.number) === number);
  if (task === undefined) throw new Error(`${botId} の最新の報告に、着手 ${number} はありません`);
  const command: unknown = JSON.parse(process.env["REX_BOT_TASK_COMMAND"] || "[]");
  if (!Array.isArray(command) || !command.every((word) => typeof word === "string")) throw new Error("REX_BOT_TASK_COMMAND must be a JSON array of strings");
  return { ...task, ...prepare(task, { repos, worktrees }), command: command.length === 0 ? [] : [...command, neverAnOption(task.text)] };
}

function neverAnOption(text: string): string {
  return text.startsWith("-") ? `\n${text}` : text;
}

function decide(store: Store, id: string, decision: string, at: string): { request: InboxRequest } {
  if (decision !== "approve" && decision !== "reject") throw new Error('the decision must be "approve" or "reject"');
  const to: RequestState = decision === "approve" ? "approved" : "rejected";
  const request = store.get(id);
  if (request === null) throw new Error(`no such request: ${id}`);
  if (request.kind !== "review") throw new Error(`only a review takes a decision, and ${id} is a ${request.kind}`);
  if (request.state === to) return { request };
  if (to === "approved" && executor() === null) throw new Error("merge_tool が未設定のため、承認できません");
  const result = store.transition({ id, expected: request.state, to, actor: `decide/${decision}`, at });
  if (result.ok) return { request: result.request };
  if (result.request !== null && result.request.state === to) return { request: result.request };
  throw new Error(`cannot ${decision} a request that is ${result.request?.state ?? "gone"}`);
}

function answer(store: Store, id: string, text: string, at: string): { request: InboxRequest } {
  const request = store.get(id);
  if (request === null) throw new Error(`no such request: ${id}`);
  if (request.kind !== "question") throw new Error(`only a question takes an answer, and ${id} is a ${request.kind}`);
  if (request.state === "done") return { request };
  const result = store.transition({
    id,
    expected: request.state,
    to: "done",
    actor: "answer",
    at,
    patch: { answer: text },
  });
  if (result.ok) return { request: result.request };
  if (result.request !== null && result.request.state === "done") return { request: result.request };
  throw new Error(`cannot answer a request that is ${result.request?.state ?? "gone"}`);
}

function executor(): Executor | null {
  if (process.env["REX_BOT_EXECUTOR"] === "fake") return new FakeExecutor(stateDir());
  const tool = process.env["REX_BOT_MERGE_TOOL"] ?? "";
  return tool === "" ? null : new MergeExecutor(tool);
}

function deliverLater(botId: string): void {
  spawn(process.execPath, [process.argv[1] as string, "deliver", botId], { detached: true, stdio: "ignore" }).unref();
}

async function deliver(store: Store, botId: string): Promise<{ sent: string[]; failed: string[] }> {
  const hermes = new HermesSource(hermesHome(), (id) => store.seenAt(id));
  const out = { sent: [] as string[], failed: [] as string[] };
  for (;;) {
    const reply = store.claimReply(botId, new Date());
    if (reply === null) return out;
    try {
      await hermes.send(botId, reply.text, reply.id);
      store.settleReply(reply.id, "sent");
      out.sent.push(reply.id);
    } catch {
      store.settleReply(reply.id, "failed");
      out.failed.push(reply.id);
    }
  }
}

function readInput(path: string): string {
  return path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8");
}

function stamps(watch: readonly string[]): string {
  return watch.map((path) => String(statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? "")).join(":");
}

// Another writer waits for the store, so the loop holds it only while it reads
function take(now: Date): Snapshot {
  const store = new Store(stateDir());
  try {
    return snapshot(store, now);
  } finally {
    store.close();
  }
}

// The pane holds one row, so a long message is cut instead of wrapped
function short(text: string): string {
  return text.length > TROUBLE_CHARS ? `${text.slice(0, TROUBLE_CHARS)}…` : text;
}

function sourceError(taken: Snapshot): string | null {
  const broken = taken.sources.find((source) => !source.ok);
  return broken === undefined ? null : `${broken.id}: ${broken.error ?? "読めません"}`;
}

function focusInbox(): void {
  const rex = join(process.env["REX_BIN_DIR"] ?? "", "rex");
  const listed = spawnSync(rex, ["block", "ls", "--json"], { encoding: "utf8" });
  if (listed.status !== 0) return;
  const { blocks } = JSON.parse(listed.stdout) as { blocks?: { block_id: string; flavor: string }[] };
  const inbox = (blocks ?? []).find((block) => block.flavor === "dev.rex-bot.inbox");
  if (inbox !== undefined) spawnSync(rex, ["block", "focus", inbox.block_id]);
}

function quit(): never {
  process.stdout.write(`${CLEAR_ALL}\u001b[?1004l\u001b[?25h\n`);
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  process.exit(0);
}

function listen(): void {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, quit);
  const input = process.stdin;
  if (!input.isTTY) return;
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.resume();
  input.on("data", (data: string) => {
    // Raw mode hands ctrl+C over as a byte instead of a signal
    if (data.includes("\u0003")) quit();
    if (data.includes("\u001b[I")) {
      try {
        focusInbox();
      } catch {
      }
    }
  });
}

async function activity(): Promise<never> {
  // The resume rule in lua/rex-bot/init.lua finds the program by this name
  process.title = "rex-bot activity";
  process.stdout.write(`\u001b[?25l\u001b[?1004h${CLEAR_ALL}`);
  listen();
  let live: Report[] = [];
  let watch: readonly string[] = [];
  let stamp = "";
  let read = 0;
  let failure: string | null = null;
  let trouble: string | null = null;
  let line = "";
  for (;;) {
    const fresh = stamps(watch);
    if (watch.length === 0 || failure !== null || fresh !== stamp || Date.now() - read >= REREAD_MS) {
      read = Date.now();
      stamp = fresh;
      try {
        const taken = take(new Date());
        watch = taken.watch;
        failure = null;
        trouble = sourceError(taken);
        // A bot whose source cannot be read is not a bot that waits for nothing, so its record stays
        if (trouble === null) {
          const next = reports(taken);
          const sent = sequences(live, next);
          if (sent.length > 0) process.stdout.write(sent.join(""));
          live = next;
        }
      } catch (error) {
        failure = reason(error);
        trouble = failure;
      }
      const text = trouble === null ? `\u001b[2m${STATUS_LINE}` : `\u001b[31m取得できません ${short(trouble)}`;
      if (text !== line) {
        process.stdout.write(`\r\u001b[2K${text}\u001b[0m`);
        line = text;
      }
    }
    await sleep(POLL_MS);
  }
}

async function run(argv: string[]): Promise<unknown> {
  const [command, ...rest] = argv;
  const now = new Date();
  const at = now.toISOString();
  const store = new Store(stateDir());
  try {
    switch (command) {
      case "snapshot":
        return snapshot(store, now);
      case "thread": {
        const { thread: drawn, tasks } = threadWithTasks(store, need(rest[0], "a bot id"));
        return { ...drawn, tasks: tasks.length };
      }
      case "task":
        return startTask(store, need(rest[0], "a bot id"), need(rest[1], "the number of a task"));
      case "seen": {
        const botId = need(rest[0], "a bot id");
        store.markSeen(botId, at);
        return { botId, seenAt: at };
      }
      case "decide":
        return decide(store, need(rest[0], "a request id"), need(rest[1], "a decision"), at);
      case "answer":
        return answer(store, need(rest[0], "a request id"), need(rest[1], "the answer text"), at);
      case "reply": {
        const botId = need(rest[0], "a bot id");
        const text = need(rest[1], "the reply text");
        const message: Message = store.addReply(randomUUID(), botId, text, at);
        deliverLater(botId);
        return { message };
      }
      case "deliver":
        return await deliver(store, need(rest[0], "a bot id"));
      case "work": {
        const merging = executor();
        store.waitingBots().forEach(deliverLater);
        return merging === null ? { reconciled: [], executed: [] } : await work(store, merging, () => new Date());
      }
      case "offer": {
        const botId = need(rest[0], "a bot id");
        const cards = parseCards(JSON.parse(readInput(need(rest[1], "a file, or - for stdin"))), botId, at);
        return store.offer(botId, cards, at);
      }
      case "add": {
        const request = parseCard(JSON.parse(readInput(need(rest[0], "a file, or - for stdin"))), at);
        const inserted = store.insert(request);
        return { inserted, request: store.get(request.id) };
      }
      default:
        throw new Error(`unknown command: ${command ?? "(none)"}\n${USAGE}`);
    }
  } finally {
    store.close();
  }
}

const argv = process.argv.slice(2);
try {
  if (argv[0] === "activity") await activity();
  else process.stdout.write(`${JSON.stringify(await run(argv))}\n`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({ error: reason(error) })}\n`);
  process.exitCode = 1;
}
