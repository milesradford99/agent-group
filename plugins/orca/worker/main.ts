// The plugin worker: a plain Node process that owns every file and Git operation. It resolves
// Orca's focused workspace to a local worktree, asks agctx (bundled as ./agctx.mjs by
// `bun run --cwd packages/agctx build`) for the Session state, watches the store so the panel and
// status bar update the moment any agent saves its context, and launches hand-off agents.

import { watch, type FSWatcher } from "node:fs";
import path from "node:path";

import type { OrcaWorkerApi } from "orca/worker";

import * as agctx from "./agctx.mjs";
import type { AgentChoice, ContextCommitView, PanelState } from "../src/protocol.ts";

const MAX_TEXT = 60 * 1024;
const MAX_PATCH = 60 * 1024;
const WSL_PREFIXES = ["\\\\wsl.localhost\\", "\\\\wsl$\\", "//wsl.localhost/"];

interface Focus {
  workspaceId: string;
  name: string;
  branch: string | null;
  path: string | null;
  reason?: string;
}

export default async function activate(orca: OrcaWorkerApi) {
  let watchers: FSWatcher[] = [];
  let watchedStore: string | null = null;
  let debounce: ReturnType<typeof setTimeout> | null = null;

  async function focus(): Promise<Focus | null> {
    const context = await orca.host.call("workspace.readContext", {});
    if (!context?.workspaceId) return null;
    const { workspaces } = await orca.host.call("workspace.list", {});
    const row = workspaces.find((workspace) => workspace.id === context.workspaceId);
    const base = {
      workspaceId: context.workspaceId,
      name: context.displayName,
      branch: context.branch || null,
    };
    if (!row) return { ...base, path: null, reason: "Orca did not list this workspace." };
    const local = row.hostId === null || row.hostId === "local";
    const wsl = WSL_PREFIXES.some((prefix) => row.path.toLowerCase().startsWith(prefix));
    if (!local || wsl) {
      return {
        ...base,
        path: null,
        reason: "Session context works on local workspaces only for now.",
      };
    }
    return { ...base, path: row.path };
  }

  function clip(text: string, max: number): { text: string; truncated: boolean } {
    return text.length > max
      ? { text: text.slice(0, max), truncated: true }
      : { text, truncated: false };
  }

  function commitView(commit: {
    commit: string;
    at: number;
    subject: string;
    sessions: readonly string[];
  }): ContextCommitView {
    return {
      commit: commit.commit,
      at: commit.at,
      subject: commit.subject,
      sessions: [...commit.sessions],
    };
  }

  async function state(): Promise<PanelState> {
    const current = await focus();
    if (!current) return { kind: "no-workspace" };
    if (!current.path)
      return { kind: "unsupported", reason: current.reason ?? "Unsupported workspace." };
    if (!agctx.resolveLayout(current.path)) {
      return { kind: "unsupported", reason: "This workspace is not a Git repository." };
    }
    const info = agctx.status(current.path);
    rewatch(current.path, info.storeDir, info.initialized);
    if (!info.initialized)
      return { kind: "not-initialized", workspaceName: current.name, branch: current.branch };
    const content = clip(agctx.readContext(current.path), MAX_TEXT);
    const unseen = agctx.changes(current.path)?.commits.map(commitView) ?? [];
    void updateStatusBar(info.sessionId, unseen);
    return {
      kind: "ready",
      workspaceName: current.name,
      sessionId: info.sessionId,
      source: info.source,
      contextPath: info.contextPath,
      context: content.text,
      truncated: content.truncated,
      turns: info.turns,
      lastAgent: info.lastAgent ? { agent: info.lastAgent.agent, at: info.lastAgent.at } : null,
      unseen,
      history: agctx.history(current.path, undefined, 30).map(commitView),
      sessions: agctx.listSessions(current.path).map((session) => ({
        id: session.id,
        current: session.current,
        worktrees: [...session.worktrees],
        updatedAt: session.updatedAt,
        lastAgent: session.lastAgent?.agent ?? null,
        turns: session.turns,
      })),
    };
  }

  async function requirePath(): Promise<Focus & { path: string }> {
    const current = await focus();
    if (!current?.path)
      throw Object.assign(new Error(current?.reason ?? "No workspace is focused."), {
        code: "conflict",
      });
    return current as Focus & { path: string };
  }

  async function updateStatusBar(sessionId: string, unseen: ContextCommitView[]): Promise<void> {
    const sessions = [...new Set(unseen.flatMap((commit) => commit.sessions))];
    await orca.host
      .call("statusBar.update", {
        id: "awareness",
        text: sessions.length ? `${sessionId} · ${sessions.length} updated` : sessionId,
        tone: sessions.length ? "accent" : "neutral",
        tooltip: sessions.length
          ? `Other Sessions changed their context: ${sessions.join(", ")}`
          : `Session ${sessionId}: no unseen context changes`,
        visible: true,
      })
      .catch(() => undefined);
  }

  function notifyChanged(): void {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      orca.panels.post("changed", { at: Date.now() });
      void state().catch(() => undefined);
    }, 400);
  }

  function rewatch(worktreePath: string, storeDir: string, initialized: boolean): void {
    const key = `${storeDir}|${worktreePath}|${initialized}`;
    if (watchedStore === key) return;
    for (const watcher of watchers) watcher.close();
    watchers = [];
    watchedStore = key;
    const targets = initialized
      ? [path.join(storeDir, "sessions"), path.join(worktreePath, ".agent-group", "sessions")]
      : [];
    for (const target of new Set(targets)) {
      try {
        watchers.push(watch(target, { recursive: true }, notifyChanged));
      } catch {
        // The folder may not exist yet; the next state() call watches it once it does.
        watchedStore = null;
      }
    }
  }

  orca.panels.handle("state", () => state());

  orca.panels.handle("init", async () => {
    agctx.init((await requirePath()).path);
    return state();
  });

  orca.panels.handle("context.write", async ({ text }) => {
    agctx.writeContext((await requirePath()).path, text, { by: "Orca" });
    return state();
  });

  orca.panels.handle("context.open", async () => {
    const current = await requirePath();
    const contextPath = agctx.status(current.path).contextPath;
    const relative = path.relative(current.path, contextPath);
    await orca.host.call("editor.open", { workspaceId: current.workspaceId, path: relative });
    return { opened: true };
  });

  orca.panels.handle("session.read", async ({ sessionId }) => {
    return clip(agctx.readContext((await requirePath()).path, sessionId), MAX_TEXT);
  });

  orca.panels.handle("show", async ({ commit, sessionId }) => {
    const patch = clip(agctx.showCommit((await requirePath()).path, commit, sessionId), MAX_PATCH);
    return { patch: patch.text, truncated: patch.truncated };
  });

  orca.panels.handle("seen", async () => {
    agctx.markSeen((await requirePath()).path);
    return state();
  });

  orca.panels.handle("handoff", async ({ agent }: { agent: AgentChoice }) => {
    const current = await requirePath();
    agctx.sync(current.path);
    return orca.host.call("agent.launch", {
      workspaceId: current.workspaceId,
      agent,
      prompt: agctx.handoffPrompt(current.path),
    });
  });

  orca.commands.register("agent-group.init", async () => {
    const current = await requirePath();
    const info = agctx.init(current.path);
    notifyChanged();
    return `Session context enabled. This worktree's Session is ${info.sessionId}.`;
  });

  orca.commands.register("agent-group.sync", async () => {
    const commit = agctx.sync((await requirePath()).path);
    notifyChanged();
    return commit ? "Session context saved." : "Nothing new to save.";
  });

  // Focus moves and agents finishing a turn are the moments context changes become interesting.
  orca.events.on("workspace.changed", () => notifyChanged());
  orca.events.on("agent.status.changed", ({ state: agentState }) => {
    if (agentState === "done" || agentState === "waiting") notifyChanged();
  });

  void state().catch((error: unknown) => orca.log(`initial state failed: ${String(error)}`));
}

export function deactivate() {}
