import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import { FakeExecutor } from "../../src/fake-executor.ts";
import { Store } from "../../src/store.ts";
import type { InboxRequest } from "../../src/types.ts";
import { CLI, type Run, expectOk, runCli, workspace } from "./cli.ts";

export type Harness = {
  root: string;
  stateDir: string;
  hermesHome: string;
  env: Record<string, string>;
  cli: (...args: string[]) => Record<string, unknown>;
  raw: (args: string[], extraEnv?: Record<string, string>, cli?: string) => Run;
  store: () => Store;
  executor: () => FakeExecutor;
  add: (request: InboxRequest) => void;
};

export function harness(): Harness {
  const space = workspace();
  after(space.cleanup);
  const hermesHome = join(space.root, "hermes");
  const env = {
    REX_BOT_STATE_DIR: space.stateDir,
    REX_BOT_HERMES_HOME: hermesHome,
    // A closed port, which keeps the tests away from a Hermes on this machine
    REX_BOT_HERMES_API: "http://127.0.0.1:9",
    REX_BOT_EXECUTOR: "fake",
  };
  const raw = (args: string[], extraEnv: Record<string, string> = {}, cli = CLI) =>
    runCli(args, { ...env, ...extraEnv }, cli);
  return {
    root: space.root,
    stateDir: space.stateDir,
    hermesHome,
    env,
    raw,
    cli: (...args: string[]) => expectOk(raw(args)),
    store: () => {
      const store = new Store(space.stateDir);
      after(() => store.close());
      return store;
    },
    executor: () => new FakeExecutor(space.stateDir),
    add: (request: InboxRequest) => {
      const path = join(space.root, `${request.id}.json`);
      writeFileSync(path, JSON.stringify(request));
      expectOk(raw(["add", path]));
    },
  };
}
