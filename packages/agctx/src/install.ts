// FILE: install.ts
// Purpose: Register the agctx hook with Claude Code or Codex. Idempotent: earlier agctx entries
// are replaced, everything else in the file is kept as it was.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type HookAgent = "claude" | "codex";
export type HookScope = "user" | "project";

const EVENTS = ["UserPromptSubmit", "Stop"] as const;
const MARKER = /\bhook\b.*--agent\s+(claude|codex)\b/;

interface HookHandler {
  type: string;
  command?: string;
  [key: string]: unknown;
}

interface HookGroup {
  matcher?: string;
  hooks?: HookHandler[];
  [key: string]: unknown;
}

export interface InstallOptions {
  readonly agent: HookAgent;
  readonly scope?: HookScope;
  /** Root used for project scope. */
  readonly projectRoot?: string;
  /** Command that starts agctx; defaults to `agctx`. */
  readonly command?: string;
  readonly home?: string;
}

export function hookConfigPath(options: InstallOptions): string {
  const home = options.home ?? os.homedir();
  const scope = options.scope ?? "user";
  if (scope === "project") {
    const root = options.projectRoot ?? process.cwd();
    return options.agent === "claude"
      ? path.join(root, ".claude", "settings.local.json")
      : path.join(root, ".codex", "hooks.json");
  }
  return options.agent === "claude"
    ? path.join(home, ".claude", "settings.json")
    : path.join(process.env.CODEX_HOME ?? path.join(home, ".codex"), "hooks.json");
}

export function installHooks(options: InstallOptions): { file: string; changed: boolean } {
  const file = hookConfigPath(options);
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const config = (before.trim() ? JSON.parse(before) : {}) as {
    hooks?: Record<string, HookGroup[]>;
  };
  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    throw new Error(`${file} does not hold a JSON object`);
  }
  const hooks = (config.hooks ??= {});
  const command = `${options.command ?? "agctx"} hook --agent ${options.agent}`;
  for (const event of EVENTS) {
    const groups = (hooks[event] ?? [])
      .map((group) => ({
        ...group,
        hooks: (group.hooks ?? []).filter((handler) => !MARKER.test(handler.command ?? "")),
      }))
      .filter((group) => group.hooks.length > 0);
    groups.push({ hooks: [{ type: "command", command, timeout: 30 }] });
    hooks[event] = groups;
  }
  const after = `${JSON.stringify(config, null, 2)}\n`;
  if (after === before) return { file, changed: false };
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, after, "utf8");
  renameSync(temporary, file);
  return { file, changed: true };
}
