// FILE: envelope.ts
// Purpose: Build the context envelope added to each prompt. Same tags and default wording as the
// Agent Group app, so an agent sees one protocol whichever surface started it.

export const DEFAULT_INSTRUCTIONS = {
  sessionContext: "Proactively maintain this file as the current Session context.",
  parentContext: "Reference context from the parent Session.",
  contextChanges:
    "Before working, run this command and incorporate relevant Context changes from other Sessions.",
  previousAgent:
    "Another agent worked on this Session before you. Read its transcript only if the context file is not enough.",
} as const;

export interface EnvelopeInput {
  readonly sessionId: string;
  readonly contextPath: string;
  readonly parentContextPath?: string | null;
  readonly awarenessCommand?: string | null;
  readonly previousAgent?: { readonly agent: string; readonly transcriptPath: string } | null;
}

export function buildEnvelope(input: EnvelopeInput): string {
  const blocks = [
    `<session_context path="${xmlAttribute(input.contextPath)}" session="${xmlAttribute(input.sessionId)}">\n${DEFAULT_INSTRUCTIONS.sessionContext}\n</session_context>`,
  ];
  if (input.parentContextPath) {
    blocks.push(
      `<parent_context path="${xmlAttribute(input.parentContextPath)}">\n${DEFAULT_INSTRUCTIONS.parentContext}\n</parent_context>`,
    );
  }
  if (input.awarenessCommand) {
    blocks.push(
      `<group_context_changes>\n${DEFAULT_INSTRUCTIONS.contextChanges}\n${input.awarenessCommand}\n</group_context_changes>`,
    );
  }
  if (input.previousAgent) {
    blocks.push(
      `<previous_agent agent="${xmlAttribute(input.previousAgent.agent)}" transcript_path="${xmlAttribute(input.previousAgent.transcriptPath)}">\n${DEFAULT_INSTRUCTIONS.previousAgent}\n</previous_agent>`,
    );
  }
  return blocks.join("\n\n");
}

export function xmlAttribute(value: string): string {
  return value.replace(/[&"<>]/g, (character) =>
    character === "&"
      ? "&amp;"
      : character === '"'
        ? "&quot;"
        : character === "<"
          ? "&lt;"
          : "&gt;",
  );
}

/** Quotes a value for a POSIX shell command line. */
export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}
