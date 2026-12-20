# Session context protocol

Version 1. Implemented by `agctx` and compatible with the Agent Group app's Context Git.

## Concepts

- **Store**: `<main checkout>/.agent-group/`, shared by every worktree of a repository. The main
  checkout is the parent of `git rev-parse --git-common-dir` (for a bare repository, the common
  directory itself). `.agent-group/` is added to the repository's `info/exclude`, so it never
  appears in project Git.
- **Session**: a durable unit of work with one `context.md`. Ids match
  `^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$` (not `__proto__`, `constructor` or `prototype`).
- **Context**: `sessions/<id>/context.md`, raw Markdown written by the user and agents. Tools
  never parse, normalize, summarize or rewrite its structure.
- **Context Git**: a Git repository rooted at the store. Only `sessions/<id>/context.md` paths are
  ever committed. `state.json` (app-owned), `agctx.json`, lock files and attachments are excluded.

## Which Session a worktree uses

First match wins:

1. `AGCTX_SESSION` in the environment;
2. a name pinned for this worktree with `agctx use <name>` (`agctx.json` → `worktrees[<path>].session`);
3. the current branch, with `/` replaced by `__` and other disallowed characters by `-`
   (`feature/login` → `feature__login`);
4. the worktree folder name, mapped the same way.

## Working copies

In the main checkout the agent edits the store copy directly. In a linked worktree it edits
`<worktree>/.agent-group/sessions/<id>/context.md`. A sync compares both copies with the hash
recorded after the previous sync (`worktrees[<path>].synced[<id>]`):

- only the working copy changed → copy it to the store;
- only the store changed (another worktree on the same Session, or an edit from a UI) → copy it
  to the working copy;
- both changed → the working copy wins; the store's version is already in Context Git, because
  every store write is committed.

Syncs run before each prompt and after each turn, under a lock directory
(`.agent-group/.agctx.lock`), followed by a commit of that Session's context if it changed.

## The envelope

Before each prompt, the hook adds this context (tags and default wording shared with the app):

- `<session_context path="…" session="…">`: always; the working copy path.
- `<parent_context path="…">`: first turn only, when the Session has a parent.
- `<group_context_changes>`: when Awareness is on and other Sessions' context text changed since
  this Session's cursor (`sessions[<id>].seenCommit`). It holds one `git -C <store> diff
  <base>..<head>` command that excludes the Session's own file. Creating an empty file is not a
  change. The agent decides whether to run it; the diff is never inlined.
- `<previous_agent agent="…" transcript_path="…">`: once, on the first prompt of a new
  transcript in a Session another transcript drove before.

After building the envelope, the cursor moves to the current Context Git head.

## Hooks

Claude Code and Codex both send JSON on stdin with `hook_event_name`, `cwd` and
`transcript_path`, and accept `{"hookSpecificOutput": {"hookEventName": "UserPromptSubmit",
"additionalContext": "…"}}` on stdout. `agctx hook` handles `UserPromptSubmit` (sync, commit,
envelope) and `Stop` / `SubagentStop` / `SessionEnd` (sync, commit). It prints nothing and exits 0
outside an opted-in repository or on error.
