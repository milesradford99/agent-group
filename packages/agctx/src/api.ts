// FILE: api.ts
// Purpose: Read and edit Sessions for user interfaces (the CLI and the Orca plugin).

import { realpathSync } from "node:fs";
import path from "node:path";

import { awarenessRange, changedSessions, sessionsFromPaths } from "./awareness.ts";
import { git, runGit } from "./git.ts";
import {
  centralContextPath,
  contextRelativePath,
  resolveLayout,
  workingContextPath,
  type Layout,
} from "./layout.ts";
import { loadMeta, sessionMeta, worktreeMeta, type AgentRecord } from "./meta.ts";
import {
  assertSessionId,
  resolveSession,
  sessionIdFromName,
  type SessionSource,
} from "./session.ts";
import { commitContext, head, listSessionIds, storeExists } from "./store.ts";
import { readText, syncContext, writeContextEverywhere } from "./sync.ts";
import { withOpenStore } from "./turn.ts";

export interface StatusInfo {
  readonly initialized: boolean;
  readonly sessionId: string;
  readonly source: SessionSource;
  readonly branch: string | null;
  readonly worktreeRoot: string;
  readonly storeDir: string;
  readonly contextPath: string;
  readonly centralContextPath: string;
  readonly parent: string | null;
  readonly turns: number;
  readonly lastAgent: AgentRecord | null;
  readonly unseenSessions: readonly string[];
}

export interface SessionSummary {
  readonly id: string;
  readonly current: boolean;
  readonly worktrees: readonly string[];
  readonly parent: string | null;
  readonly turns: number;
  readonly lastAgent: AgentRecord | null;
  readonly updatedAt: number | null;
  readonly lastSubject: string | null;
  readonly bytes: number;
}

export interface ContextCommit {
  readonly commit: string;
  readonly at: number;
  readonly subject: string;
  readonly sessions: readonly string[];
}

export interface ChangesInfo {
  readonly base: string;
  readonly head: string;
  readonly commits: readonly ContextCommit[];
}

const env = (): NodeJS.ProcessEnv => process.env;

function requireLayout(cwd: string): Layout {
  const layout = resolveLayout(cwd);
  if (!layout) throw new Error(`${cwd} is not inside a Git repository`);
  return layout;
}

export function status(cwd: string, environment: NodeJS.ProcessEnv = env()): StatusInfo {
  const layout = requireLayout(cwd);
  const initialized = storeExists(layout);
  const meta = loadMeta(layout.storeDir);
  const session = resolveSession(layout, meta, environment);
  const record = meta.sessions[session.id] ?? {};
  let unseenSessions: string[] = [];
  if (initialized) {
    const range = awarenessRange(layout.storeDir, record.seenCommit);
    if (range.base !== range.head) {
      unseenSessions = changedSessions(layout.storeDir, range.base, range.head).filter(
        (id) => id !== session.id,
      );
    }
  }
  return {
    initialized,
    sessionId: session.id,
    source: session.source,
    branch: layout.branch,
    worktreeRoot: layout.worktreeRoot,
    storeDir: layout.storeDir,
    contextPath: workingContextPath(layout, session.id),
    centralContextPath: centralContextPath(layout.storeDir, session.id),
    parent: record.parent ?? null,
    turns: record.turns ?? 0,
    lastAgent: record.lastAgent ?? null,
    unseenSessions,
  };
}

/** Opts the repository in: creates the store and this worktree's Session. */
export function init(cwd: string, environment: NodeJS.ProcessEnv = env()): StatusInfo {
  withOpenStore(cwd, environment, () => undefined, { create: true });
  sync(cwd, environment);
  return status(cwd, environment);
}

export function sync(cwd: string, environment: NodeJS.ProcessEnv = env()): string | null {
  return withOpenStore(cwd, environment, ({ layout, meta, session }) => {
    syncContext(layout, meta, session.id);
    return commitContext(layout.storeDir, session.id, `Update context for ${session.id}`);
  });
}

/** Pins this worktree to a named Session (null returns it to the branch default). */
export function useSession(
  cwd: string,
  name: string | null,
  options: { readonly parent?: string | null } = {},
  environment: NodeJS.ProcessEnv = env(),
): StatusInfo {
  withOpenStore(
    cwd,
    environment,
    ({ layout, meta }) => {
      const record = worktreeMeta(meta, layout.worktreeRoot);
      if (name === null) delete record.session;
      else record.session = assertSessionId(name);
      if (options.parent !== undefined) {
        const target = name ?? resolveSession(layout, meta, environment).id;
        sessionMeta(meta, target).parent =
          options.parent === null ? null : assertSessionId(options.parent);
      }
    },
    { create: true },
  );
  return status(cwd, environment);
}

export function setAwareness(cwd: string, enabled: boolean, environment = env()): void {
  withOpenStore(cwd, environment, ({ meta, session }) => {
    sessionMeta(meta, session.id).awareness = enabled;
  });
}

export function listSessions(
  cwd: string,
  environment: NodeJS.ProcessEnv = env(),
): SessionSummary[] {
  const layout = requireLayout(cwd);
  if (!storeExists(layout)) return [];
  const meta = loadMeta(layout.storeDir);
  const current = resolveSession(layout, meta, environment).id;
  const worktreesBySession = new Map<string, string[]>();
  for (const worktree of listWorktrees(layout.mainRoot)) {
    const pinned = meta.worktrees[worktree.path]?.session;
    const id = pinned ?? sessionIdFromName(worktree.branch ?? path.basename(worktree.path));
    worktreesBySession.set(id, [...(worktreesBySession.get(id) ?? []), worktree.path]);
  }
  return listSessionIds(layout.storeDir).map((id) => {
    const record = meta.sessions[id] ?? {};
    const last = runGit(layout.storeDir, [
      "log",
      "-1",
      "--format=%ct%x1f%s",
      "--",
      contextRelativePath(id),
    ]).stdout.trim();
    const [time, subject] = last ? last.split("\x1f") : [];
    return {
      id,
      current: id === current,
      worktrees: worktreesBySession.get(id) ?? [],
      parent: record.parent ?? null,
      turns: record.turns ?? 0,
      lastAgent: record.lastAgent ?? null,
      updatedAt: time ? Number(time) * 1000 : null,
      lastSubject: subject ?? null,
      bytes: Buffer.byteLength(readText(centralContextPath(layout.storeDir, id)) ?? ""),
    };
  });
}

/** This worktree's working copy for its own Session; the store copy for any other. */
export function readContext(cwd: string, sessionId?: string, environment = env()): string {
  const layout = requireLayout(cwd);
  const meta = loadMeta(layout.storeDir);
  const own = resolveSession(layout, meta, environment).id;
  const id = sessionId ? assertSessionId(sessionId) : own;
  const working = id === own ? readText(workingContextPath(layout, id)) : null;
  return working ?? readText(centralContextPath(layout.storeDir, id)) ?? "";
}

export function writeContext(
  cwd: string,
  text: string,
  options: { readonly sessionId?: string; readonly by?: string } = {},
  environment = env(),
): string | null {
  return withOpenStore(
    cwd,
    environment,
    ({ layout, meta, session }) => {
      const id = options.sessionId ? assertSessionId(options.sessionId) : session.id;
      if (id === session.id) {
        syncContext(layout, meta, id);
        writeContextEverywhere(layout, meta, id, text);
      } else {
        // Another Session: write the store copy; its worktree pulls it on the next sync.
        writeContextEverywhere({ ...layout, isMainWorktree: true }, meta, id, text);
      }
      return commitContext(
        layout.storeDir,
        id,
        `Edit context for ${id}${options.by ? ` from ${options.by}` : ""}`,
      );
    },
    { create: true },
  );
}

export function history(
  cwd: string,
  sessionId?: string,
  limit = 50,
  environment = env(),
): ContextCommit[] {
  const layout = requireLayout(cwd);
  if (!storeExists(layout)) return [];
  const id = sessionId
    ? assertSessionId(sessionId)
    : resolveSession(layout, loadMeta(layout.storeDir), environment).id;
  return parseLog(
    git(layout.storeDir, [
      "log",
      `--max-count=${limit}`,
      "--format=%x1e%H%x1f%ct%x1f%s",
      "--numstat",
      "--",
      contextRelativePath(id),
    ]),
  ).filter((commit) => commit.sessions.length > 0);
}

/** Context commits from other Sessions this Session has not seen yet. */
export function changes(cwd: string, environment = env()): ChangesInfo | null {
  const layout = requireLayout(cwd);
  if (!storeExists(layout)) return null;
  const meta = loadMeta(layout.storeDir);
  const own = resolveSession(layout, meta, environment).id;
  const range = awarenessRange(layout.storeDir, meta.sessions[own]?.seenCommit);
  if (range.base === range.head) return { ...range, commits: [] };
  const commits = parseLog(
    git(layout.storeDir, [
      "log",
      "--format=%x1e%H%x1f%ct%x1f%s",
      "--numstat",
      `${range.base}..${range.head}`,
      "--",
      "sessions/*/context.md",
    ]),
  )
    .map((commit) => ({ ...commit, sessions: commit.sessions.filter((id) => id !== own) }))
    .filter((commit) => commit.sessions.length > 0);
  return { ...range, commits };
}

export function markSeen(cwd: string, environment = env()): string | null {
  return withOpenStore(cwd, environment, ({ layout, meta, session }) => {
    const current = head(layout.storeDir);
    sessionMeta(meta, session.id).seenCommit = current;
    return current;
  });
}

/** The patch a commit made to context files, optionally limited to one Session. */
export function showCommit(cwd: string, commit: string, sessionId?: string): string {
  const layout = requireLayout(cwd);
  if (!/^[0-9a-f]{7,64}$/i.test(commit)) throw new Error(`Invalid commit "${commit}"`);
  const pathspec = sessionId
    ? contextRelativePath(assertSessionId(sessionId))
    : "sessions/*/context.md";
  return git(layout.storeDir, ["show", "--format=", "--no-color", commit, "--", pathspec]);
}

/** A short first prompt for an agent taking over this Session; the hook adds the rest. */
export function handoffPrompt(cwd: string, environment = env()): string {
  const info = status(cwd, environment);
  return `Continue the work of Session "${info.sessionId}". Start by reading ${info.contextPath}, the current Session context, and keep it up to date as you work.`;
}

interface WorktreeEntry {
  readonly path: string;
  readonly branch: string | null;
}

export function listWorktrees(mainRoot: string): WorktreeEntry[] {
  const result = runGit(mainRoot, ["worktree", "list", "--porcelain"]);
  if (!result.ok) return [];
  const entries: WorktreeEntry[] = [];
  for (const block of result.stdout.split("\n\n")) {
    const lines = block.split("\n");
    const worktree = lines.find((line) => line.startsWith("worktree "))?.slice(9);
    if (!worktree || lines.includes("bare")) continue;
    const ref = lines.find((line) => line.startsWith("branch "))?.slice(7) ?? null;
    entries.push({
      path: safeRealpath(worktree),
      branch: ref ? ref.replace(/^refs\/heads\//, "") : null,
    });
  }
  return entries;
}

function safeRealpath(candidate: string): string {
  try {
    return realpathSync(candidate);
  } catch {
    return candidate;
  }
}

function parseLog(output: string): ContextCommit[] {
  return output
    .split("\x1e")
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [header = "", ...files] = chunk.split("\n");
      const [commit = "", time = "0", subject = ""] = header.split("\x1f");
      const paths = files.map((line) => {
        const fields = line.split("\t");
        if (fields.length < 3) return line;
        // --numstat: an empty file being created is not a context change.
        return fields[0] === "0" && fields[1] === "0" ? "" : (fields[2] ?? "");
      });
      return { commit, at: Number(time) * 1000, subject, sessions: sessionsFromPaths(paths) };
    });
}
