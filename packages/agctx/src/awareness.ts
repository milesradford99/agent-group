// FILE: awareness.ts
// Purpose: Pull-based Awareness: what other Sessions changed in their context since this one last
// looked. The agent receives a bounded command, never the diff itself.

import { git } from "./git.ts";
import { contextRelativePath } from "./layout.ts";
import { shellQuote } from "./envelope.ts";
import { head, reachableCommit, rootCommit } from "./store.ts";

const CONTEXT_PATHSPEC = "sessions/*/context.md";

export interface Awareness {
  readonly base: string;
  readonly head: string;
  /** Other Sessions whose context changed between base and head. */
  readonly sessions: readonly string[];
  readonly command: string;
}

export function awarenessRange(
  storeDir: string,
  seenCommit: string | null | undefined,
): { base: string; head: string } {
  const current = head(storeDir);
  return { base: reachableCommit(storeDir, seenCommit) ?? rootCommit(storeDir), head: current };
}

export function pendingAwareness(
  storeDir: string,
  sessionId: string,
  seenCommit: string | null | undefined,
): Awareness | null {
  const range = awarenessRange(storeDir, seenCommit);
  if (range.base === range.head) return null;
  const sessions = changedSessions(storeDir, range.base, range.head).filter(
    (id) => id !== sessionId,
  );
  if (sessions.length === 0) return null;
  const exclude = `:(exclude)${contextRelativePath(sessionId)}`;
  return {
    ...range,
    sessions,
    command: `git -C ${shellQuote(storeDir)} diff ${range.base}..${range.head} -- ${shellQuote(CONTEXT_PATHSPEC)} ${shellQuote(exclude)}`,
  };
}

/** Sessions whose context text changed between two commits; creating an empty file is not a change. */
export function changedSessions(storeDir: string, from: string, to: string): string[] {
  const numstat = git(storeDir, ["diff", "--numstat", `${from}..${to}`, "--", CONTEXT_PATHSPEC]);
  return sessionsFromPaths(
    numstat
      .split("\n")
      .map((line) => line.split("\t"))
      .filter(([added, removed]) => added !== "0" || removed !== "0")
      .map((fields) => fields[2] ?? ""),
  );
}

export function sessionsFromPaths(paths: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const entry of paths) {
    const match = /^sessions\/([^/]+)\/context\.md$/.exec(entry.trim());
    if (match?.[1]) ids.add(match[1]);
  }
  return [...ids].sort();
}
