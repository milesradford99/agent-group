#!/usr/bin/env node
// FILE: cli.ts
// Purpose: The agctx command line.

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import {
  changes,
  handoffPrompt,
  history,
  init,
  listSessions,
  markSeen,
  readContext,
  setAwareness,
  showCommit,
  status,
  sync,
  useSession,
} from "./api.ts";
import { handleHook } from "./hook.ts";
import { installHooks, type HookAgent, type HookScope } from "./install.ts";

const HELP = `agctx — explicit, inspectable Session context shared by every agent and worktree

Usage: agctx <command> [options]

Setup
  init                      Opt this repository in (creates .agent-group/ in the main checkout)
  install <claude|codex>    Register the prompt hook  [--project] [--command <cmd>]

Daily use
  status                    Show this worktree's Session, context file and unseen changes
  path                      Print the context file path for this worktree's Session
  cat [session]             Print a Session's context
  use <name> | --clear      Pin this worktree to a named Session  [--parent <session>]
  sessions                  List Sessions with their worktrees and last update
  log [session]             Context history of a Session
  changes                   Context changes from other Sessions not seen yet
  seen                      Mark those changes as seen
  show <commit> [session]   Print the patch a context commit made
  sync                      Reconcile this worktree's copy with the store and commit
  awareness <on|off>        Toggle Awareness for this Session
  handoff                   Print a first prompt for an agent taking over this Session

Hooks
  hook [--agent <name>]     Hook entry point for Claude Code and Codex (reads JSON on stdin)

Add --json to status, sessions, log and changes for machine-readable output.
`;

function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      agent: { type: "string" },
      project: { type: "boolean" },
      command: { type: "string" },
      parent: { type: "string" },
      clear: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, ...rest] = positionals;
  const cwd = process.cwd();
  const print = (value: unknown, text: () => string) =>
    process.stdout.write(values.json ? `${JSON.stringify(value, null, 2)}\n` : `${text()}\n`);

  switch (command) {
    case undefined:
    case "help":
      process.stdout.write(HELP);
      return 0;
    case "hook": {
      try {
        const raw = readFileSync(0, "utf8");
        const output = handleHook(raw.trim() ? JSON.parse(raw) : {}, {
          agent: values.agent ?? null,
        });
        if (output) process.stdout.write(`${output}\n`);
      } catch (error) {
        process.stderr.write(
          `agctx hook: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      }
      return 0;
    }
    case "init": {
      const info = init(cwd);
      print(
        info,
        () => `Initialized ${info.storeDir}\nSession ${info.sessionId}: ${info.contextPath}`,
      );
      return 0;
    }
    case "install": {
      const agent = rest[0];
      if (agent !== "claude" && agent !== "codex")
        throw new Error("Usage: agctx install <claude|codex>");
      const scope: HookScope = values.project ? "project" : "user";
      const result = installHooks({
        agent: agent as HookAgent,
        scope,
        projectRoot: cwd,
        ...(values.command ? { command: values.command } : {}),
      });
      const note =
        agent === "codex"
          ? "\nCodex asks you to review new hooks once: run /hooks inside Codex."
          : "";
      process.stdout.write(
        `${result.changed ? "Updated" : "Already up to date:"} ${result.file}${note}\n`,
      );
      return 0;
    }
    case "status": {
      const info = status(cwd);
      print(info, () =>
        [
          `Session    ${info.sessionId} (${info.source})`,
          `Context    ${info.contextPath}`,
          `Store      ${info.storeDir}${info.initialized ? "" : " (not initialized: run agctx init)"}`,
          `Turns      ${info.turns}${info.lastAgent ? `, last by ${info.lastAgent.agent} at ${info.lastAgent.at}` : ""}`,
          ...(info.parent ? [`Parent     ${info.parent}`] : []),
          `Unseen     ${info.unseenSessions.length ? info.unseenSessions.join(", ") : "none"}`,
        ].join("\n"),
      );
      return 0;
    }
    case "path":
      process.stdout.write(`${status(cwd).contextPath}\n`);
      return 0;
    case "cat":
      process.stdout.write(readContext(cwd, rest[0]));
      return 0;
    case "use": {
      const name = values.clear ? null : (rest[0] ?? null);
      if (name === null && !values.clear) throw new Error("Usage: agctx use <name> | --clear");
      const info = useSession(
        cwd,
        name,
        values.parent !== undefined ? { parent: values.parent } : {},
      );
      print(info, () => `This worktree now uses Session ${info.sessionId} (${info.source})`);
      return 0;
    }
    case "sessions": {
      const sessions = listSessions(cwd);
      print(sessions, () =>
        sessions.length === 0
          ? "No Sessions yet. Run agctx init."
          : sessions
              .map(
                (session) =>
                  `${session.current ? "*" : " "} ${session.id}${session.updatedAt ? `  ${new Date(session.updatedAt).toISOString()}` : ""}${session.worktrees.length ? `  ${session.worktrees.join(", ")}` : ""}`,
              )
              .join("\n"),
      );
      return 0;
    }
    case "log": {
      const commits = history(cwd, rest[0]);
      print(commits, () =>
        commits
          .map(
            (commit) =>
              `${commit.commit.slice(0, 10)}  ${new Date(commit.at).toISOString()}  ${commit.subject}`,
          )
          .join("\n"),
      );
      return 0;
    }
    case "changes": {
      const info = changes(cwd);
      print(info, () =>
        !info || info.commits.length === 0
          ? "No unseen context changes from other Sessions."
          : info.commits
              .map(
                (commit) =>
                  `${commit.commit.slice(0, 10)}  ${new Date(commit.at).toISOString()}  ${commit.sessions.join(", ")}`,
              )
              .join("\n"),
      );
      return 0;
    }
    case "seen":
      markSeen(cwd);
      return 0;
    case "show":
      if (!rest[0]) throw new Error("Usage: agctx show <commit> [session]");
      process.stdout.write(`${showCommit(cwd, rest[0], rest[1])}\n`);
      return 0;
    case "sync": {
      const commit = sync(cwd);
      process.stdout.write(commit ? `Committed ${commit}\n` : "Nothing to commit\n");
      return 0;
    }
    case "awareness":
      if (rest[0] !== "on" && rest[0] !== "off") throw new Error("Usage: agctx awareness <on|off>");
      setAwareness(cwd, rest[0] === "on");
      return 0;
    case "handoff":
      process.stdout.write(`${handoffPrompt(cwd)}\n`);
      return 0;
    default:
      process.stderr.write(`Unknown command "${command}"\n\n${HELP}`);
      return 2;
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`agctx: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
