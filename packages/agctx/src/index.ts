// FILE: index.ts
// Purpose: Public API of agctx, the explicit Session context protocol.

export * from "./api.ts";
export { buildEnvelope, DEFAULT_INSTRUCTIONS, type EnvelopeInput } from "./envelope.ts";
export { handleHook, detectAgent, type HookPayload } from "./hook.ts";
export { installHooks, hookConfigPath, type HookAgent, type HookScope } from "./install.ts";
export { resolveLayout, type Layout } from "./layout.ts";
export { sessionIdFromName, isSessionId } from "./session.ts";
export { finishTurn, prepareTurn, type TurnInput, type TurnResult } from "./turn.ts";
