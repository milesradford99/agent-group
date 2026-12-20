// FILE: session.ts
// Purpose: Decide which Session a worktree belongs to.
//
// Order: AGCTX_SESSION, then a name pinned with `agctx use`, then the branch, then the worktree
// folder name. Ids follow the Agent Group entity id rule so the app can read the same store.

import path from "node:path";

import { RESERVED, assertSessionId } from "./ids.ts";
import type { Layout } from "./layout.ts";
import type { Meta } from "./meta.ts";

/** Maps a branch or folder name to a session id: `feature/login` becomes `feature__login`. */
export function sessionIdFromName(name: string): string {
  let slug = name
    .trim()
    .replaceAll("/", "__")
    .replace(/[^A-Za-z0-9._:-]/g, "-");
  if (!/^[A-Za-z0-9]/.test(slug)) slug = `s${slug}`;
  slug = slug.slice(0, 200);
  return RESERVED.has(slug) ? `s-${slug}` : slug;
}

export type SessionSource = "env" | "pinned" | "branch" | "folder";

export interface ResolvedSession {
  readonly id: string;
  readonly source: SessionSource;
}

export function resolveSession(
  layout: Layout,
  meta: Meta,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedSession {
  const fromEnv = env.AGCTX_SESSION?.trim();
  if (fromEnv) return { id: assertSessionId(fromEnv), source: "env" };
  const pinned = meta.worktrees[layout.worktreeRoot]?.session;
  if (pinned) return { id: pinned, source: "pinned" };
  if (layout.branch) return { id: sessionIdFromName(layout.branch), source: "branch" };
  return { id: sessionIdFromName(path.basename(layout.worktreeRoot)), source: "folder" };
}

export { assertSessionId, isSessionId } from "./ids.ts";
