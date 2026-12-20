// The panel ↔ worker contract, declared once: src/panel.tsx and worker/main.ts both read it.
export {};

export type AgentChoice = "claude" | "codex";

export interface ContextCommitView {
  commit: string;
  at: number;
  subject: string;
  sessions: string[];
}

export interface SessionView {
  id: string;
  current: boolean;
  worktrees: string[];
  updatedAt: number | null;
  lastAgent: string | null;
  turns: number;
}

export type PanelState =
  | { kind: "no-workspace" }
  | { kind: "unsupported"; reason: string }
  | { kind: "not-initialized"; workspaceName: string; branch: string | null }
  | {
      kind: "ready";
      workspaceName: string;
      sessionId: string;
      source: string;
      contextPath: string;
      context: string;
      truncated: boolean;
      turns: number;
      lastAgent: { agent: string; at: string } | null;
      unseen: ContextCommitView[];
      history: ContextCommitView[];
      sessions: SessionView[];
    };

declare module "orca" {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests {
    state: { input: Record<string, never>; output: PanelState };
    init: { input: Record<string, never>; output: PanelState };
    "context.write": { input: { text: string }; output: PanelState };
    "context.open": { input: Record<string, never>; output: { opened: boolean } };
    "session.read": { input: { sessionId: string }; output: { text: string; truncated: boolean } };
    show: {
      input: { commit: string; sessionId?: string };
      output: { patch: string; truncated: boolean };
    };
    seen: { input: Record<string, never>; output: PanelState };
    handoff: { input: { agent: AgentChoice }; output: { terminalId: string } };
  }
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginPanelEvents {
    changed: { at: number };
  }
}
