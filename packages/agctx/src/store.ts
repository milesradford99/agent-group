// FILE: store.ts
// Purpose: Create and commit to Context Git, the store's private history of every context.md.
//
// Mirrors the Agent Group app's Context Git so both can share one store: same layout, same
// bootstrap flag and the same rule that only `sessions/<id>/context.md` is ever committed.

import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import path from "node:path";

import { NO_SIGN_COMMIT, git, gitQuiet, runGit } from "./git.ts";
import { STORE_DIRNAME, contextRelativePath, type Layout } from "./layout.ts";
import { META_FILENAME } from "./meta.ts";
import { isSessionId } from "./session.ts";

const BOOTSTRAP_COMPLETE_CONFIG = "agent-group.contextBootstrapComplete";
const INTERNAL_EXCLUDES = [
  "state.json",
  "state.json.*.tmp",
  "sessions/*/attachments/",
  META_FILENAME,
  `${META_FILENAME}.*.tmp`,
  ".agctx.lock/",
] as const;
const OUTER_EXCLUDE = `${STORE_DIRNAME}/`;

export function storeExists(layout: Layout): boolean {
  return existsSync(path.join(layout.storeDir, ".git"));
}

/** Creates the store and its Context Git when missing; safe to call on every turn. */
export function ensureStore(layout: Layout): void {
  const { storeDir } = layout;
  assertNotSymlink(storeDir, `${STORE_DIRNAME} must not be a symlink`);
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  const gitDir = path.join(storeDir, ".git");
  assertNotSymlink(gitDir, `${STORE_DIRNAME}/.git must not be a symlink`);
  if (!existsSync(gitDir)) git(storeDir, ["init", "--quiet"]);
  const top = git(storeDir, ["rev-parse", "--show-toplevel"]);
  if (path.resolve(top) !== path.resolve(storeDir)) {
    throw new Error(`Context Git root must be ${storeDir}`);
  }
  git(storeDir, ["config", "--local", "user.name", "Agent Group"]);
  git(storeDir, ["config", "--local", "user.email", "agent-group@localhost"]);
  ensureExcludeLines(path.join(gitDir, "info", "exclude"), INTERNAL_EXCLUDES);
  ensureOuterExclude(layout.worktreeRoot);

  if (!gitQuiet(storeDir, ["rev-parse", "--verify", "--quiet", "HEAD"])) {
    git(storeDir, ["read-tree", "--empty"]);
    git(storeDir, [...NO_SIGN_COMMIT, "--allow-empty", "-m", "Initialize context history"]);
  }
  if (!gitQuiet(storeDir, ["config", "--local", "--get", BOOTSTRAP_COMPLETE_CONFIG])) {
    const untracked = listSessionIds(storeDir)
      .map(contextRelativePath)
      .filter((relative) => existsSync(path.join(storeDir, relative)));
    if (untracked.length > 0) {
      git(storeDir, ["add", "--", ...untracked]);
      if (!gitQuiet(storeDir, ["diff", "--cached", "--quiet"])) {
        git(storeDir, [...NO_SIGN_COMMIT, "-m", "Bootstrap existing contexts"]);
      }
    }
    git(storeDir, ["config", "--local", BOOTSTRAP_COMPLETE_CONFIG, "true"]);
  }
}

/** Commits one Session's context.md if it changed; returns the new commit or null. */
export function commitContext(storeDir: string, sessionId: string, message: string): string | null {
  const relative = contextRelativePath(sessionId);
  git(storeDir, ["add", "-A", "--", relative]);
  if (gitQuiet(storeDir, ["diff", "--cached", "--quiet", "--", relative])) return null;
  git(storeDir, [...NO_SIGN_COMMIT, "--only", "-m", message, "--", relative]);
  return head(storeDir);
}

export function head(storeDir: string): string {
  return git(storeDir, ["rev-parse", "HEAD"]);
}

export function rootCommit(storeDir: string): string {
  const roots = git(storeDir, ["rev-list", "--max-parents=0", "HEAD"]).split(/\s+/).filter(Boolean);
  const root = roots.at(-1);
  if (!root) throw new Error("Context Git has no root commit");
  return root;
}

/** Returns `candidate` when it is a commit reachable from HEAD, else null. */
export function reachableCommit(
  storeDir: string,
  candidate: string | null | undefined,
): string | null {
  if (!candidate || !/^[0-9a-f]{40,64}$/i.test(candidate)) return null;
  const resolved = runGit(storeDir, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
  if (!resolved.ok) return null;
  const commit = resolved.stdout.trim();
  return gitQuiet(storeDir, ["merge-base", "--is-ancestor", commit, "HEAD"]) ? commit : null;
}

export function listSessionIds(storeDir: string): string[] {
  let entries;
  try {
    entries = readdirSync(path.join(storeDir, "sessions"), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isDirectory() && isSessionId(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function ensureOuterExclude(worktreeRoot: string): void {
  const resolved = runGit(worktreeRoot, ["rev-parse", "--git-path", "info/exclude"]);
  if (!resolved.ok) return;
  const relative = resolved.stdout.trim();
  ensureExcludeLines(path.resolve(worktreeRoot, relative), [OUTER_EXCLUDE]);
}

function ensureExcludeLines(excludePath: string, lines: readonly string[]): void {
  const directory = path.dirname(excludePath);
  assertNotSymlink(directory, `${directory} must not be a symlink`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertNotSymlink(excludePath, `${excludePath} must not be a symlink`);
  let content = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
  const present = new Set(content.split(/\r?\n/));
  for (const line of lines) {
    if (present.has(line)) continue;
    const addition = `${content.length > 0 && !content.endsWith("\n") ? "\n" : ""}${line}\n`;
    appendFileSync(excludePath, addition, { encoding: "utf8", mode: 0o600 });
    content += addition;
  }
}

function assertNotSymlink(candidate: string, message: string): void {
  try {
    if (lstatSync(candidate).isSymbolicLink()) throw new Error(message);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
