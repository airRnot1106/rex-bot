import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Node, Part } from "./spec.ts";

export type Task = { number: number; title: string; repo: string; branch: string; text: string };

const NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

export function isRepo(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const names = value.split("/");
  return names.length === 2 && names.every((name) => NAME.test(name) && !name.endsWith(".git"));
}

export function isBranchSafeAsArgumentAndPath(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 200) return false;
  return value.split("/").every((name) => NAME.test(name) && !name.includes("..") && !name.endsWith(".") && !name.endsWith(".lock"));
}

const holdsTask = (node: Node): boolean => node.type === "Task" || node.children.some(holdsTask);

export function anyTaskIn(parts: Part[]): boolean {
  return parts.some((part) => part.kind === "ui" && holdsTask(part.root));
}

export function tasksOf(parts: Part[]): Task[] {
  const tasks: Task[] = [];
  const visit = (node: Node, title: string) => {
    if (node.type === "Task") {
      const { repo, branch, text } = node.props as { repo: string; branch: string; text: string };
      tasks.push({ number: tasks.length + 1, title, repo, branch, text });
      node.props["number"] = String(tasks.length);
    }
    const below = node.type === "Card" ? String(node.props["title"]) : title;
    for (const child of node.children) visit(child, below);
  };
  for (const part of parts) if (part.kind === "ui") visit(part.root, "");
  return tasks;
}

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function has(dir: string, ref: string): boolean {
  try {
    git(dir, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
    return true;
  } catch {
    return false;
  }
}

function checkedOutAt(dir: string, branch: string): string | null {
  let path: string | null = null;
  for (const line of git(dir, "worktree", "list", "--porcelain").split("\n")) {
    if (line.startsWith("worktree ")) path = line.slice("worktree ".length);
    if (line === `branch refs/heads/${branch}`) return path;
  }
  return null;
}

export function prepare(task: Task, folders: { repos: string; worktrees: string }): { path: string; created: boolean } {
  if (!isRepo(task.repo) || !isBranchSafeAsArgumentAndPath(task.branch)) throw new Error("the task does not name a repository and a branch");
  const repo = join(folders.repos, task.repo);
  if (!existsSync(join(repo, ".git"))) throw new Error(`no repository at ${repo}`);
  git(repo, "fetch", "--quiet", "origin");
  const there = checkedOutAt(repo, task.branch);
  if (there !== null) return { path: there, created: false };

  const path = join(folders.worktrees, task.repo, task.branch.replaceAll("/", "-"));
  if (existsSync(path)) throw new Error(`${path} is in the way, and does not hold ${task.branch}`);
  mkdirSync(join(folders.worktrees, task.repo), { recursive: true });
  if (has(repo, `refs/heads/${task.branch}`)) git(repo, "worktree", "add", "--quiet", path, task.branch);
  else if (has(repo, `refs/remotes/origin/${task.branch}`)) git(repo, "worktree", "add", "--quiet", "--track", "-b", task.branch, path, `origin/${task.branch}`);
  else git(repo, "worktree", "add", "--quiet", "--no-track", "-b", task.branch, path, "origin/HEAD");
  return { path, created: true };
}
