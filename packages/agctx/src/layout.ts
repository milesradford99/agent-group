// FILE: layout.ts
// Purpose: Locate the shared Context store for any worktree of a repository.
//
// Every worktree of one repository shares one store at `<main checkout>/.agent-group/`, the same
// on-disk format the Agent Group app uses. Linked worktrees keep a working copy of their Session's
// `context.md` inside themselves (`<worktree>/.agent-group/sessions/<id>/context.md`) so sandboxed
// agents can edit it without writing outside their workspace; `sync` reconciles the two.

import { realpathSync } from "node:fs";
import path from "node:path";

import { git, runGit } from "./git.ts";

export const STORE_DIRNAME = ".agent-group";

export interface Layout {
  /** Root of the worktree the command runs in. */
  readonly worktreeRoot: string;
  /** Root of the main checkout (or the bare repository) that owns the shared store. */
  readonly mainRoot: string;
  /** Absolute path of the shared store, `<mainRoot>/.agent-group`. */
  readonly storeDir: string;
  /** True when this worktree is the main checkout, so its working copy is the store itself. */
  readonly isMainWorktree: boolean;
  /** Current branch name, or null on a detached HEAD. */
  readonly branch: string | null;
}

export function resolveLayout(cwd: string): Layout | null {
  const top = runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return null;
  const worktreeRoot = realpathSync(top.stdout.trim());
  const commonDir = realpathSync(
    path.resolve(worktreeRoot, git(worktreeRoot, ["rev-parse", "--git-common-dir"])),
  );
  const mainRoot = path.basename(commonDir) === ".git" ? path.dirname(commonDir) : commonDir;
  const branchResult = runGit(worktreeRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  return {
    worktreeRoot,
    mainRoot,
    storeDir: path.join(mainRoot, STORE_DIRNAME),
    isMainWorktree: mainRoot === worktreeRoot,
    branch: branchResult.ok ? branchResult.stdout.trim() || null : null,
  };
}

export function centralContextPath(storeDir: string, sessionId: string): string {
  return path.join(storeDir, "sessions", sessionId, "context.md");
}

export function workingContextPath(layout: Layout, sessionId: string): string {
  return layout.isMainWorktree
    ? centralContextPath(layout.storeDir, sessionId)
    : path.join(layout.worktreeRoot, STORE_DIRNAME, "sessions", sessionId, "context.md");
}

export function contextRelativePath(sessionId: string): string {
  return path.posix.join("sessions", sessionId, "context.md");
}
