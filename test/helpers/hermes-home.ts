import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Said = [role: string, text: string, toolCalls?: string];

const SCHEMA = `
create table sessions (id text primary key, source text, started_at real, ended_at real);
create table messages (id integer primary key, session_id text, role text, content text, tool_calls text, timestamp real);
`;

const SCHEDULED = {
  enabled: true,
  next_run_at: "2026-12-25T09:10:00+09:00",
  last_run_at: "2026-12-24T09:10:30+09:00",
  last_status: "ok",
};

export const profileDir = (home: string, profile: string): string => join(home, "profiles", profile);

export function writeProfile(home: string, profile: string, job: object = {}): DatabaseSync {
  const dir = profileDir(home, profile);
  mkdirSync(join(dir, "cron"), { recursive: true });
  writeFileSync(join(dir, ".env"), "API_SERVER_ENABLED=true\nAPI_SERVER_KEY=secret\n");
  writeFileSync(join(dir, "cron", "jobs.json"), JSON.stringify({ jobs: [{ ...SCHEDULED, ...job }] }));
  const db = new DatabaseSync(join(dir, "state.db"));
  db.exec(SCHEMA);
  return db;
}

export function addSession(db: DatabaseSync, id: string, source: string, at: number, said: Said[], end: number | null = at + 9): void {
  db.prepare("insert into sessions values (?, ?, ?, ?)").run(id, source, at, end);
  const add = db.prepare("insert into messages (session_id, role, content, tool_calls, timestamp) values (?, ?, ?, ?, ?)");
  said.forEach(([role, text, toolCalls], i) => add.run(id, role, text, toolCalls ?? null, at + i + 1));
}
