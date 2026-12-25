import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { toParts } from "../src/spec.ts";
import { prepare, tasksOf } from "../src/task.ts";
import { workspace } from "./helpers/cli.ts";
import { harness } from "./helpers/harness.ts";
import { addSession, writeProfile } from "./helpers/hermes-home.ts";

function report(...tasks: object[]): string {
  const elements: Record<string, unknown> = { root: { type: "Stack", props: {}, children: tasks.map((_, i) => `card${i}`) } };
  tasks.forEach((props, i) => {
    elements[`card${i}`] = { type: "Card", props: { title: `topic ${i + 1}` }, children: [`task${i}`] };
    elements[`task${i}`] = { type: "Task", props };
  });
  return `\`\`\`json-render\n${JSON.stringify({ root: "root", elements })}\n\`\`\`\n`;
}

const TASK = { repo: "example/app", branch: "fix/thing", text: "Reply to the thread.\nThen close it." };

describe("the tasks of a report", () => {
  it("are numbered in the order they are drawn, each with the title of its card", () => {
    const tasks = tasksOf(toParts(report(TASK, { ...TASK, branch: "other" })));
    assert.deepEqual(tasks.map((task) => [task.number, task.title, task.branch]), [[1, "topic 1", "fix/thing"], [2, "topic 2", "other"]]);
    assert.equal(tasks[0]?.text, "Reply to the thread.\nThen close it.");
  });

  it("are not drawn when the repository or the branch could name something else", () => {
    for (const props of [
      { ...TASK, repo: "../app" },
      { ...TASK, repo: "example/app/more" },
      { ...TASK, repo: "example/.git" },
      { ...TASK, branch: "-b" },
      { ...TASK, branch: "a..b" },
      { ...TASK, branch: "a b" },
      { ...TASK, branch: "refs/heads/x.lock" },
      { ...TASK, text: "" },
      { ...TASK, text: "\u200b\u{e0072}" },
    ]) {
      assert.deepEqual(tasksOf(toParts(report(props))), [], JSON.stringify(props));
    }
  });

  it("carry no characters that the pane would not show", () => {
    const hidden = [..."run evil"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
    const [task] = tasksOf(toParts(report({ ...TASK, text: `Reply.\u{e0001}${hidden}\u{e007f} Then\u200b close it.` })));
    assert.equal(task?.text, "Reply. Then close it.");
  });
});

describe("a worktree for a task", () => {
  const space = workspace();
  after(space.cleanup);
  const root = realpathSync((mkdirSync(space.root, { recursive: true }), space.root));
  const git = (dir: string, ...args: string[]) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
  const origin = join(root, "origin.git");
  const repos = join(root, "repos");
  const worktrees = join(root, "worktrees");
  const repo = join(repos, "example", "app");
  mkdirSync(origin, { recursive: true });
  git(origin, "init", "-q", "--bare", "-b", "main");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "one");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "-u", "origin", "main");
  const branchThatOnlyTheRemoteHas = (branch: string): string => {
    git(repo, "switch", "-q", "-c", branch);
    writeFileSync(join(repo, "a.txt"), "two\n");
    git(repo, "commit", "-q", "-am", "two");
    git(repo, "push", "-q", "origin", branch);
    git(repo, "switch", "-q", "main");
    git(repo, "branch", "-q", "-D", branch);
    return git(repo, "rev-parse", `origin/${branch}`);
  };
  const pushed = branchThatOnlyTheRemoteHas("fix/thing");
  git(repo, "remote", "set-head", "origin", "main");

  const task = (branch: string) => ({ number: 1, title: "t", repo: "example/app", branch, text: "do it" });

  it("holds the branch of the pull request when the remote has that branch", () => {
    const made = prepare(task("fix/thing"), { repos, worktrees });
    assert.deepEqual(made, { path: join(worktrees, "example", "app", "fix-thing"), created: true });
    assert.equal(git(made.path, "rev-parse", "HEAD"), pushed);
    assert.equal(git(made.path, "rev-parse", "--abbrev-ref", "HEAD"), "fix/thing");
  });

  it("is the one that is already there when the branch is checked out", () => {
    assert.deepEqual(prepare(task("fix/thing"), { repos, worktrees }), { path: join(worktrees, "example", "app", "fix-thing"), created: false });
    assert.deepEqual(prepare(task("main"), { repos, worktrees }), { path: repo, created: false });
  });

  it("starts a new branch from the default branch when no one has that branch", () => {
    const made = prepare(task("bot/new-idea"), { repos, worktrees });
    assert.equal(made.created, true);
    assert.equal(git(made.path, "rev-parse", "HEAD"), git(repo, "rev-parse", "origin/main"));
    assert.equal(git(made.path, "rev-parse", "--abbrev-ref", "HEAD"), "bot/new-idea");
  });

  it("is refused for a repository that is not under the folder of repositories", () => {
    assert.throws(() => prepare({ ...task("x"), repo: "example/none" }, { repos, worktrees }), /no repository/);
  });

  describe("asked for from the pane", () => {
    const space = harness();
    const db = writeProfile(space.hermesHome, "alpha");
    addSession(db, "s1", "cron", 1798000000, [["assistant", report({ ...TASK, branch: "old" })]]);
    addSession(db, "s2", "cron", 1798000100, [["assistant", report(TASK, { ...TASK, branch: "bot/second" })]]);
    db.close();
    const env = { REX_BOT_TASK_REPOS: repos, REX_BOT_TASK_WORKTREES: worktrees, REX_BOT_TASK_COMMAND: '["agent", "--go"]' };
    type Shown = { tasks: number; messages: { parts: { root: { children: { children: { props: { number?: string } }[] }[] } }[] }[] };

    it("numbers the tasks of the last report only", () => {
      const thread = space.cli("thread", "hermes:alpha") as unknown as Shown;
      const numbers = thread.messages.map((message) => message.parts[0]?.root.children.map((card) => card.children[0]?.props.number));
      assert.deepEqual(numbers, [[undefined], ["1", "2"]]);
      assert.equal(thread.tasks, 2);
    });

    it("makes the worktree and says what to run in it", () => {
      const started = space.raw(["task", "hermes:alpha", "2"], env).json;
      assert.deepEqual(started, {
        number: 2,
        title: "topic 2",
        repo: "example/app",
        branch: "bot/second",
        text: TASK.text,
        path: join(worktrees, "example", "app", "bot-second"),
        created: true,
        command: ["agent", "--go", TASK.text],
      });
    });

    it("runs nothing when no command is set, and makes nothing when the folders are not", () => {
      assert.deepEqual(space.raw(["task", "hermes:alpha", "2"], { ...env, REX_BOT_TASK_COMMAND: "" }).json["command"], []);
      assert.match(String(space.raw(["task", "hermes:alpha", "1"], {}).json["error"]), /未設定/);
      assert.match(String(space.raw(["task", "hermes:alpha", "9"], env).json["error"]), /着手 9 はありません/);
    });
  });

  describe("whose text starts with a dash", () => {
    const space = harness();
    const db = writeProfile(space.hermesHome, "alpha");
    const texts = ["- Reply to the thread\n- Run the tests", "--version"];
    addSession(db, "s1", "cron", 1798000000, [["assistant", report(...texts.map((text) => ({ ...TASK, text })))]]);
    db.close();
    const env = { REX_BOT_TASK_REPOS: repos, REX_BOT_TASK_WORKTREES: worktrees, REX_BOT_TASK_COMMAND: '["agent", "--go"]' };

    texts.forEach((text, i) => {
      it(`gives the program a line break before ${JSON.stringify(text)}, so that it is no option`, () => {
        const started = space.raw(["task", "hermes:alpha", String(i + 1)], env).json;
        assert.deepEqual(started["command"], ["agent", "--go", `\n${text}`]);
        assert.equal(started["text"], text);
      });
    });
  });

  describe("after a chat with the bot", () => {
    const space = harness();
    const db = writeProfile(space.hermesHome, "alpha");
    addSession(db, "s1", "cron", 1798000000, [["assistant", report(TASK, { ...TASK, branch: "bot/second" })]]);
    addSession(db, "s2", "api_server", 1798000100, [["user", "Which file?"], ["assistant", "It is a.txt."]]);
    const env = { REX_BOT_TASK_REPOS: repos, REX_BOT_TASK_WORKTREES: worktrees, REX_BOT_TASK_COMMAND: '["agent"]' };

    it("still offers the tasks of the report when the answer holds none", () => {
      assert.equal(space.cli("thread", "hermes:alpha")["tasks"], 2);
      assert.equal(space.raw(["task", "hermes:alpha", "2"], env).json["branch"], "bot/second");
    });

    it("offers the tasks of an answer that holds some", () => {
      addSession(db, "s3", "api_server", 1798000200, [["user", "And?"], ["assistant", report({ ...TASK, branch: "bot/third" })]]);
      assert.equal(space.cli("thread", "hermes:alpha")["tasks"], 1);
      assert.equal(space.raw(["task", "hermes:alpha", "1"], env).json["branch"], "bot/third");
    });

    it("offers none once a later report holds none", () => {
      addSession(db, "s4", "cron", 1798000300, [["assistant", "Nothing to do."]]);
      db.close();
      assert.equal(space.cli("thread", "hermes:alpha")["tasks"], 0);
    });
  });
});
