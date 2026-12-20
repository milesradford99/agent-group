// FILE: turn.ts
// Purpose: The two moments agctx acts on: before a prompt (sync, commit, build the envelope) and
// after a turn (sync and commit, so other worktrees and the Orca panel see the result at once).

import { mkdirSync } from "node:fs";

import { pendingAwareness, type Awareness } from "./awareness.ts";
import { buildEnvelope } from "./envelope.ts";
import { centralContextPath, resolveLayout, workingContextPath, type Layout } from "./layout.ts";
import { withStoreLock } from "./lock.ts";
import { loadMeta, saveMeta, sessionMeta, type AgentRecord, type Meta } from "./meta.ts";
import { resolveSession, type ResolvedSession } from "./session.ts";
import { commitContext, ensureStore, head, storeExists } from "./store.ts";
import { syncContext, type SyncOutcome } from "./sync.ts";

export interface TurnInput {
  readonly cwd: string;
  readonly agent?: string | null;
  readonly transcriptPath?: string | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: Date;
}

export interface TurnResult {
  readonly session: ResolvedSession;
  readonly contextPath: string;
  readonly firstTurn: boolean;
  readonly sync: SyncOutcome;
  readonly awareness: Awareness | null;
  readonly previousAgent: AgentRecord | null;
  readonly envelope: string;
}

interface Opened {
  readonly layout: Layout;
  readonly meta: Meta;
  readonly session: ResolvedSession;
}

/** Runs `action` under the store lock with the store ensured; null when the repo has not opted in. */
export function withOpenStore<T>(
  cwd: string,
  env: NodeJS.ProcessEnv,
  action: (opened: Opened) => T,
  options: { readonly create?: boolean } = {},
): T | null {
  const layout = resolveLayout(cwd);
  if (!layout) return null;
  if (!options.create && !storeExists(layout)) return null;
  mkdirSync(layout.storeDir, { recursive: true, mode: 0o700 });
  return withStoreLock(layout.storeDir, () => {
    ensureStore(layout);
    const meta = loadMeta(layout.storeDir);
    const result = action({ layout, meta, session: resolveSession(layout, meta, env) });
    saveMeta(layout.storeDir, meta);
    return result;
  });
}

export function prepareTurn(input: TurnInput): TurnResult | null {
  const env = input.env ?? process.env;
  return withOpenStore(input.cwd, env, ({ layout, meta, session }) => {
    const { storeDir } = layout;
    const record = sessionMeta(meta, session.id);
    const sync = syncContext(layout, meta, session.id);
    commitContext(storeDir, session.id, `Update context for ${session.id}`);

    const awareness =
      record.awareness === false ? null : pendingAwareness(storeDir, session.id, record.seenCommit);
    const firstTurn = (record.turns ?? 0) === 0;
    const agent = input.agent ?? "agent";
    const transcriptPath = input.transcriptPath ?? null;
    const last = record.lastAgent ?? null;
    const previousAgent =
      last?.transcriptPath &&
      (last.transcriptPath !== transcriptPath || (transcriptPath === null && last.agent !== agent))
        ? last
        : null;

    record.turns = (record.turns ?? 0) + 1;
    record.seenCommit = head(storeDir);
    record.lastAgent = { agent, transcriptPath, at: (input.now ?? new Date()).toISOString() };

    const contextPath = workingContextPath(layout, session.id);
    const envelope = buildEnvelope({
      sessionId: session.id,
      contextPath,
      parentContextPath:
        firstTurn && record.parent ? centralContextPath(storeDir, record.parent) : null,
      awarenessCommand: awareness?.command ?? null,
      previousAgent: previousAgent?.transcriptPath
        ? { agent: previousAgent.agent, transcriptPath: previousAgent.transcriptPath }
        : null,
    });
    return { session, contextPath, firstTurn, sync, awareness, previousAgent, envelope };
  });
}

export function finishTurn(
  input: TurnInput,
): { session: ResolvedSession; commit: string | null } | null {
  return withOpenStore(input.cwd, input.env ?? process.env, ({ layout, meta, session }) => {
    syncContext(layout, meta, session.id);
    return {
      session,
      commit: commitContext(layout.storeDir, session.id, `Update context for ${session.id}`),
    };
  });
}
