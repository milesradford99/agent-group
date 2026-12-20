// FILE: hook.ts
// Purpose: One hook command for Claude Code and Codex. Both send the same JSON on stdin
// (`hook_event_name`, `cwd`, `session_id`, `transcript_path`) and accept
// `hookSpecificOutput.additionalContext` on stdout for UserPromptSubmit.
//
// The hook never blocks the agent: outside an opted-in repository, or on any error, it prints
// nothing and exits 0 (errors go to stderr).

import { finishTurn, prepareTurn } from "./turn.ts";

export interface HookPayload {
  readonly hook_event_name?: string;
  readonly cwd?: string;
  readonly session_id?: string;
  readonly transcript_path?: string;
}

export function detectAgent(explicit: string | null, payload: HookPayload): string {
  if (explicit) return explicit;
  const transcript = payload.transcript_path ?? "";
  if (/[/\\]\.codex[/\\]/.test(transcript)) return "codex";
  if (/[/\\]\.claude[/\\]/.test(transcript)) return "claude";
  return "agent";
}

/** Returns what the hook should print to stdout (possibly empty). */
export function handleHook(
  payload: HookPayload,
  options: { readonly agent?: string | null; readonly env?: NodeJS.ProcessEnv } = {},
): string {
  const cwd = payload.cwd || process.cwd();
  const input = {
    cwd,
    agent: detectAgent(options.agent ?? null, payload),
    transcriptPath: payload.transcript_path ?? null,
    env: options.env ?? process.env,
  };
  switch (payload.hook_event_name) {
    case "UserPromptSubmit": {
      const turn = prepareTurn(input);
      if (!turn) return "";
      return JSON.stringify({
        hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: turn.envelope },
      });
    }
    case "Stop":
    case "SubagentStop":
    case "SessionEnd":
      finishTurn(input);
      return "";
    default:
      return "";
  }
}
