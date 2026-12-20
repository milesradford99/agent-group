// FILE: meta.ts
// Purpose: agctx's own bookkeeping, kept apart from the app-owned state.json.
//
// `.agent-group/agctx.json` holds awareness cursors, pinned worktree sessions, sync baselines and
// the last agent transcript per Session. It is excluded from Context Git.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { isSessionId } from "./ids.ts";

export const META_FILENAME = "agctx.json";

export interface AgentRecord {
  readonly agent: string;
  readonly transcriptPath: string | null;
  readonly at: string;
}

export interface SessionMeta {
  seenCommit?: string | null;
  parent?: string | null;
  turns?: number;
  awareness?: boolean;
  lastAgent?: AgentRecord | null;
}

export interface WorktreeMeta {
  session?: string;
  /** Hash of the context text both copies held after the last sync, per session id. */
  synced?: Record<string, string>;
}

export interface Meta {
  version: 1;
  sessions: Record<string, SessionMeta>;
  worktrees: Record<string, WorktreeMeta>;
}

export function emptyMeta(): Meta {
  return { version: 1, sessions: {}, worktrees: {} };
}

export function loadMeta(storeDir: string): Meta {
  let raw: string;
  try {
    raw = readFileSync(path.join(storeDir, META_FILENAME), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyMeta();
    throw error;
  }
  const parsed = JSON.parse(raw) as Partial<Meta>;
  const meta = emptyMeta();
  for (const [id, value] of Object.entries(parsed.sessions ?? {})) {
    if (isSessionId(id) && value && typeof value === "object") meta.sessions[id] = value;
  }
  for (const [root, value] of Object.entries(parsed.worktrees ?? {})) {
    if (path.isAbsolute(root) && value && typeof value === "object") meta.worktrees[root] = value;
  }
  return meta;
}

export function saveMeta(storeDir: string, meta: Meta): void {
  const target = path.join(storeDir, META_FILENAME);
  const temporary = `${target}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(meta, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, target);
}

export function sessionMeta(meta: Meta, id: string): SessionMeta {
  meta.sessions[id] ??= {};
  return meta.sessions[id];
}

export function worktreeMeta(meta: Meta, root: string): WorktreeMeta {
  meta.worktrees[root] ??= {};
  return meta.worktrees[root];
}
