# agctx

Explicit, inspectable Session context for coding agents, shared across agents and Git worktrees.

Every Session (by default, every branch) gets one raw Markdown `context.md` that the agent keeps
current and you can read, edit and diff. A private Context Git records every version. Agents see
what other Sessions changed only when it matters, through a command they choose to run, never
through hidden summaries. When another agent takes over, it starts from the same file.

This is the protocol from the Agent Group app, extracted so it works with any shell: plain
terminals, [Orca](https://github.com/stablyai/orca) (see [`plugins/orca`](../../plugins/orca)), or
the Agent Group app itself, which reads the same store.

## Quick start

```sh
bun run --cwd packages/agctx build      # writes dist/agctx.mjs (and the Orca plugin bundle)
npm install -g ./packages/agctx         # puts `agctx` on PATH

agctx install claude                    # once per machine: prompt hook for Claude Code
agctx install codex                     # once per machine: prompt hook for Codex (then /hooks to trust it)

cd my-repo && agctx init                # once per repository: opt in
```

From then on, every prompt you send to Claude Code or Codex in that repository, in any worktree,
carries a short envelope:

```xml
<session_context path="/…/.agent-group/sessions/feature__login/context.md" session="feature__login">
Proactively maintain this file as the current Session context.
</session_context>

<group_context_changes>
Before working, run this command and incorporate relevant Context changes from other Sessions.
git -C /…/repo/.agent-group diff 1a2b…..3c4d… -- 'sessions/*/context.md' ':(exclude)sessions/feature__login/context.md'
</group_context_changes>
```

The hooks do nothing in repositories that have not run `agctx init`, and never block a prompt.

## Commands

| Command                         | What it does                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `agctx status`                  | This worktree's Session, its context file and Sessions with unseen changes                              |
| `agctx cat [session]`           | Print a Session's context                                                                               |
| `agctx use <name>` / `--clear`  | Pin this worktree to a named Session (`--parent <session>` adds the parent's context on the first turn) |
| `agctx sessions`                | Every Session with its worktrees and last update                                                        |
| `agctx log [session]`           | Context history                                                                                         |
| `agctx changes` / `agctx seen`  | Unseen context changes from other Sessions, and mark them seen                                          |
| `agctx show <commit> [session]` | The patch a context commit made                                                                         |
| `agctx handoff`                 | A first prompt for the next agent taking over this Session                                              |
| `agctx awareness on\|off`       | Toggle Awareness for this Session                                                                       |

`status`, `sessions`, `log` and `changes` accept `--json`.

## How it works

See [PROTOCOL.md](PROTOCOL.md) for the exact rules. In short:

```text
repo/                                  main checkout
├── .agent-group/                      shared store (hidden from project Git)
│   ├── .git/                          Context Git: history of every context.md
│   ├── agctx.json                     awareness cursors, pinned Sessions, sync baselines
│   └── sessions/<id>/context.md       the store copy of each Session's context
└── …
../repo-login/                         linked worktree (e.g. created by Orca)
└── .agent-group/sessions/feature__login/context.md   working copy the agent edits
```

Linked worktrees keep a working copy inside themselves so sandboxed agents (Codex
`workspace-write`, Claude Code's working directories) can edit it without writing outside their
workspace. Each prompt and each finished turn syncs it with the store and commits.

## Development

```sh
bun run --cwd packages/agctx test        # node:test, needs git
bun run --cwd packages/agctx typecheck
node packages/agctx/src/cli.ts status    # run from source (Node ≥ 22.18 strips types)
```
