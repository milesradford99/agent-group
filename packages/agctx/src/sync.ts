// FILE: sync.ts
// Purpose: Reconcile a linked worktree's working copy of context.md with the shared store.
//
// Both copies are compared with the text they held after the last sync. A copy that changed wins;
// when both changed, the worktree wins because the agent working there wrote it last, and the
// store's version is already preserved in Context Git (every store write is committed).

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { centralContextPath, workingContextPath, type Layout } from "./layout.ts";
import { worktreeMeta, type Meta } from "./meta.ts";

export type SyncOutcome = "unchanged" | "pushed" | "pulled" | "conflict-pushed" | "created";

export function syncContext(layout: Layout, meta: Meta, sessionId: string): SyncOutcome {
  const central = centralContextPath(layout.storeDir, sessionId);
  if (layout.isMainWorktree) {
    if (readText(central) !== null) return "unchanged";
    writeText(central, "");
    return "created";
  }
  const working = workingContextPath(layout, sessionId);
  const record = worktreeMeta(meta, layout.worktreeRoot);
  record.synced ??= {};
  const base = record.synced[sessionId];

  const centralText = readText(central);
  const workingText = readText(working);
  const centralHash = centralText === null ? null : hash(centralText);
  const workingHash = workingText === null ? null : hash(workingText);

  if (centralText === null && workingText === null) {
    writeText(central, "");
    writeText(working, "");
    record.synced[sessionId] = hash("");
    return "created";
  }
  if (centralHash === workingHash) {
    record.synced[sessionId] = centralHash ?? hash("");
    return "unchanged";
  }
  const workingChanged = workingText !== null && workingHash !== base;
  const centralChanged = centralText !== null && centralHash !== base;
  if (workingChanged && workingText !== null) {
    writeText(central, workingText);
    record.synced[sessionId] = workingHash ?? hash("");
    return centralChanged && base !== undefined ? "conflict-pushed" : "pushed";
  }
  if (centralText !== null) {
    writeText(working, centralText);
    record.synced[sessionId] = centralHash ?? hash("");
    return "pulled";
  }
  // Only the working copy exists and it matches the baseline: the store copy was removed.
  writeText(central, workingText ?? "");
  record.synced[sessionId] = workingHash ?? hash("");
  return "pushed";
}

/** Writes text into the store copy and, for a linked worktree, its working copy and baseline. */
export function writeContextEverywhere(
  layout: Layout,
  meta: Meta,
  sessionId: string,
  text: string,
): void {
  writeText(centralContextPath(layout.storeDir, sessionId), text);
  if (layout.isMainWorktree) return;
  writeText(workingContextPath(layout, sessionId), text);
  const record = worktreeMeta(meta, layout.worktreeRoot);
  record.synced ??= {};
  record.synced[sessionId] = hash(text);
}

export function readText(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function writeText(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, text, "utf8");
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
