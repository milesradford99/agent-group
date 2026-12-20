# Agent Group Context for Orca

An [Orca](https://github.com/stablyai/orca) plugin that makes Session context visible: what each
worktree's agent keeps in its `context.md`, what other Sessions changed, the full history of every
version, and a button to hand the Session to another agent. It is the user interface for
[`agctx`](../../packages/agctx).

## What you get

- **Session Context panel** (right sidebar):
  - **Context**: this worktree's `context.md`, rendered, editable in place or in Orca's editor.
  - **Awareness**: context changes other Sessions made since this one last looked, with diffs.
  - **History**: every saved version of this Session's context, with diffs.
  - **Sessions**: every Session in the repository, its worktrees and last agent.
  - **Hand off**: starts Codex or Claude Code in this worktree, pointed at the same context.
- **Status bar**: the Session name, highlighted when other Sessions changed their context.
- **Commands**: enable Session context for a repository; save it now.

## Install (development)

```sh
bun run --cwd packages/agctx build       # bundles agctx into worker/agctx.mjs
orca plugin dev load plugins/orca        # approve the full-access prompt once
npm install -g ./packages/agctx          # the agctx CLI for the hooks
agctx install claude && agctx install codex
```

Optionally opt every new worktree's repository in from `orca.yaml`:

```yaml
scripts:
  setup: |
    agctx init
```

The plugin needs full access (`trusted-worker`) because its worker reads and writes the context
files and runs Git. Remote (SSH/WSL) workspaces are not supported yet.

## Tests

The tests use Orca's own test kit, so they run the worker and panel the way Orca does:

```sh
bun run --cwd packages/agctx build
orca plugin test plugins/orca
```
