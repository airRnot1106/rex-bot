// Parses the cards that bots offer. README.md documents their format, and test/contract.test.ts checks it.

import { oneLine } from "./spec.ts";
import type { InboxRequest, Target } from "./types.ts";

type Raw = Record<string, unknown>;

function object(value: unknown, what: string): Raw {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${what} must be an object`);
  return value as Raw;
}

function text(raw: Raw, key: string, what: string): string {
  const value = raw[key];
  if (typeof value !== "string" || value === "") throw new Error(`${what} needs ${key}, a text that is not empty`);
  return value;
}

// The pane draws each of these as one row, and a line break in it would draw a row the bot made up
function shown(raw: Raw, key: string, what: string): string {
  return text({ [key]: oneLine(text(raw, key, what)) }, key, what);
}

function list<T>(value: unknown, what: string, item: (value: unknown) => T): T[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${what} must be a list`);
  return value.map(item);
}

function field(value: unknown): { label: string; value: string } {
  const raw = object(value, "one of a card's fields");
  if (typeof raw["value"] !== "string") throw new Error("one of a card's fields needs value, a text");
  return { label: shown(raw, "label", "one of a card's fields"), value: oneLine(raw["value"]) };
}

function option(value: unknown): string {
  if (typeof value !== "string") throw new Error("a card's options must be texts");
  return oneLine(value);
}

function parseTarget(value: unknown): Target {
  const raw = object(value, "a card's target");
  if (raw["kind"] !== "pull_request") throw new Error('a card\'s target needs kind, "pull_request"');
  const number = raw["number"];
  if (!Number.isInteger(number) || (number as number) < 1) throw new Error("a card's target needs number, a whole number");
  const repo = text(raw, "repo", "a card's target");
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) throw new Error("a card's target needs repo, as OWNER/NAME");
  return { kind: "pull_request", repo, number: number as number, revision: text(raw, "revision", "a card's target") };
}

export function parseCard(value: unknown, now: string): InboxRequest {
  const raw = object(value, "a card");
  const id = text(raw, "id", "a card");
  const kind = raw["kind"];
  if (kind !== "review" && kind !== "question") throw new Error('a card needs kind, "review" or "question"');
  if (raw["state"] !== undefined && raw["state"] !== "pending") throw new Error("a new card has to be pending");
  if (kind === "review" && raw["action"] !== "merge") throw new Error('a review needs action, "merge"');
  return {
    id,
    botId: text(raw, "botId", "a card"),
    kind,
    title: shown(raw, "title", "a card"),
    fields: list(raw["fields"], "a card's fields", field),
    options: list(raw["options"], "a card's options", option),
    action: kind === "review" ? "merge" : null,
    target: kind === "review" ? parseTarget(raw["target"]) : null,
    state: "pending",
    answer: null,
    note: null,
    replacedBy: null,
    createdAt: typeof raw["createdAt"] === "string" ? raw["createdAt"] : now,
    updatedAt: typeof raw["updatedAt"] === "string" ? raw["updatedAt"] : now,
  };
}

export function parseCards(value: unknown, botId: string, now: string): InboxRequest[] {
  if (!Array.isArray(value)) throw new Error("offer takes a list of cards");
  return value.map((card) => parseCard({ ...object(card, "a card"), botId }, now));
}
