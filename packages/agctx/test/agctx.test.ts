import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  changes,
  handleHook,
  history,
  init,
  installHooks,
  listSessions,
  markSeen,
  prepareTurn,
  readContext,
  sessionIdFromName,
  status,
  useSession,
  writeContext,
} from "../src/index.ts";
import { noEnv, sandbox, sh, type Sandbox } from "./helpers.ts";

let box: Sandbox;
beforeEach(() => {
  box = sandbox();
});
afterEach(() => box.cleanup());

const turn = (cwd: string, agent = "claude", transcriptPath: string | null = null) =>
  prepareTurn({ cwd, agent, transcriptPath, env: noEnv });

describe("session ids", () => {
  it("maps branch names to entity ids", () => {
    assert.equal(sessionIdFromName("feature/login"), "feature__login");
    assert.equal(sessionIdFromName("fix #12"), "fix--12");
    assert.equal(sessionIdFromName("_wip"), "s_wip");
    assert.equal(sessionIdFromName("constructor"), "s-constructor");
  });
});

describe("opt-in", () => {
  it("does nothing until the repository runs init", () => {
    assert.equal(turn(box.main), null);
    assert.equal(existsSync(path.join(box.main, ".agent-group")), false);
    assert.equal(
      handleHook({ hook_event_name: "UserPromptSubmit", cwd: box.main }, { env: noEnv }),
      "",
    );
  });

  it("does nothing outside a Git repository", () => {
    assert.equal(turn(box.root), null);
  });

  it("init creates the store, hides it from project Git and commits nothing into the project", () => {
    const info = init(box.main, noEnv);
    assert.equal(info.sessionId, "main");
    assert.equal(info.initialized, true);
    assert.equal(sh(box.main, "status", "--porcelain"), "");
    assert.match(
      readFileSync(path.join(box.main, ".git", "info", "exclude"), "utf8"),
      /^\.agent-group\/$/m,
    );
  });
});

describe("turns", () => {
  it("builds the envelope with the working copy path", () => {
    init(box.main, noEnv);
    const result = turn(box.main);
    assert.ok(result);
    assert.equal(result.firstTurn, true);
    assert.equal(result.contextPath, path.join(box.main, ".agent-group/sessions/main/context.md"));
    assert.match(
      result.envelope,
      /<session_context path=".*\/sessions\/main\/context\.md" session="main">/,
    );
    assert.doesNotMatch(result.envelope, /group_context_changes/);
    assert.equal(turn(box.main)?.firstTurn, false);
  });

  it("emits the hook JSON both agents accept", () => {
    init(box.main, noEnv);
    const output = JSON.parse(
      handleHook(
        { hook_event_name: "UserPromptSubmit", cwd: box.main },
        { agent: "codex", env: noEnv },
      ),
    );
    assert.equal(output.hookSpecificOutput.hookEventName, "UserPromptSubmit");
    assert.match(output.hookSpecificOutput.additionalContext, /<session_context /);
  });

  it("commits context edits into Context Git on Stop", () => {
    init(box.main, noEnv);
    const { contextPath } = turn(box.main)!;
    writeFileSync(contextPath, "# Goal\nShip login\n");
    handleHook({ hook_event_name: "Stop", cwd: box.main }, { env: noEnv });
    const commits = history(box.main, undefined, 50, noEnv);
    assert.equal(commits[0]?.subject, "Update context for main");
    assert.match(
      sh(path.join(box.main, ".agent-group"), "show", "HEAD:sessions/main/context.md"),
      /Ship login/,
    );
  });

  it("points a new agent at the previous agent's transcript once", () => {
    init(box.main, noEnv);
    turn(box.main, "codex", "/home/u/.codex/sessions/a.jsonl");
    const switched = turn(box.main, "claude", "/home/u/.claude/projects/p/b.jsonl")!;
    assert.match(
      switched.envelope,
      /<previous_agent agent="codex" transcript_path="\/home\/u\/\.codex\/sessions\/a\.jsonl">/,
    );
    const again = turn(box.main, "claude", "/home/u/.claude/projects/p/b.jsonl")!;
    assert.doesNotMatch(again.envelope, /previous_agent/);
  });

  it("adds the parent context on the first turn only", () => {
    init(box.main, noEnv);
    const child = box.worktree("child", "child");
    useSession(child, null, { parent: "main" }, noEnv);
    const first = turn(child)!;
    assert.match(
      first.envelope,
      /<parent_context path=".*\/repo\/\.agent-group\/sessions\/main\/context\.md">/,
    );
    assert.doesNotMatch(turn(child)!.envelope, /parent_context/);
  });
});

describe("worktrees share one store", () => {
  it("keeps a working copy inside the worktree and syncs it both ways", () => {
    init(box.main, noEnv);
    const login = box.worktree("login", "feature/login");
    const result = turn(login)!;
    assert.equal(result.session.id, "feature__login");
    assert.equal(
      result.contextPath,
      path.join(login, ".agent-group/sessions/feature__login/context.md"),
    );
    assert.equal(sh(login, "status", "--porcelain"), "");

    writeFileSync(result.contextPath, "agent notes\n");
    handleHook({ hook_event_name: "Stop", cwd: login }, { env: noEnv });
    const central = path.join(box.main, ".agent-group/sessions/feature__login/context.md");
    assert.equal(readFileSync(central, "utf8"), "agent notes\n");

    writeContext(box.main, "edited in Orca\n", { sessionId: "feature__login", by: "Orca" }, noEnv);
    turn(login);
    assert.equal(readFileSync(result.contextPath, "utf8"), "edited in Orca\n");
  });

  it("tells a Session about other Sessions' context changes, then stops", () => {
    init(box.main, noEnv);
    turn(box.main);
    const login = box.worktree("login", "feature/login");
    const first = turn(login)!;
    writeFileSync(first.contextPath, "decided: OAuth\n");
    handleHook({ hook_event_name: "Stop", cwd: login }, { env: noEnv });

    assert.deepEqual(status(box.main, noEnv).unseenSessions, ["feature__login"]);
    assert.deepEqual(
      changes(box.main, noEnv)?.commits.map((commit) => commit.sessions),
      [["feature__login"]],
    );
    const seen = turn(box.main)!;
    assert.deepEqual(seen.awareness?.sessions, ["feature__login"]);
    assert.match(
      seen.envelope,
      /git -C .*\.agent-group diff [0-9a-f]+\.\.[0-9a-f]+ -- 'sessions\/\*\/context\.md' ':\(exclude\)sessions\/main\/context\.md'/,
    );
    assert.equal(turn(box.main)!.awareness, null);
  });

  it("ignores empty context files and the Session's own edits", () => {
    init(box.main, noEnv);
    const login = box.worktree("login", "feature/login");
    turn(login);
    assert.equal(turn(box.main)!.awareness, null);
    writeFileSync(path.join(box.main, ".agent-group/sessions/main/context.md"), "mine\n");
    turn(box.main);
    assert.equal(turn(box.main)!.awareness, null);
  });

  it("markSeen clears pending changes", () => {
    init(box.main, noEnv);
    turn(box.main);
    writeContext(box.main, "x\n", { sessionId: "other" }, noEnv);
    assert.equal(changes(box.main, noEnv)?.commits.length, 1);
    markSeen(box.main, noEnv);
    assert.equal(changes(box.main, noEnv)?.commits.length, 0);
  });

  it("lists Sessions with their worktrees", () => {
    init(box.main, noEnv);
    const login = box.worktree("login", "feature/login");
    turn(login);
    const sessions = listSessions(box.main, noEnv);
    assert.deepEqual(
      sessions.map((session) => [session.id, session.current, session.worktrees]),
      [
        ["feature__login", false, [login]],
        ["main", true, [box.main]],
      ],
    );
  });

  it("pins a worktree to a named Session and honours AGCTX_SESSION", () => {
    init(box.main, noEnv);
    const login = box.worktree("login", "feature/login");
    assert.equal(useSession(login, "auth", {}, noEnv).sessionId, "auth");
    assert.equal(
      status(login, { ...noEnv, AGCTX_SESSION: "env-session" }).sessionId,
      "env-session",
    );
    assert.equal(useSession(login, null, {}, noEnv).sessionId, "feature__login");
    assert.throws(() => useSession(login, "../escape", {}, noEnv), /Invalid session id/);
  });

  it("reads the live working copy for this worktree's own Session", () => {
    init(box.main, noEnv);
    const login = box.worktree("login", "feature/login");
    const { contextPath } = turn(login)!;
    writeFileSync(contextPath, "in progress\n");
    assert.equal(readContext(login, undefined, noEnv), "in progress\n");
    assert.equal(readContext(box.main, "feature__login", noEnv), "");
  });
});

describe("compatibility with the Agent Group app", () => {
  it("bootstraps existing app contexts into Context Git", () => {
    const sessionDir = path.join(box.main, ".agent-group/sessions/app-session");
    writeFileSyncDeep(path.join(sessionDir, "context.md"), "from the app\n");
    init(box.main, noEnv);
    assert.match(
      sh(path.join(box.main, ".agent-group"), "log", "--format=%s"),
      /Bootstrap existing contexts/,
    );
    assert.equal(readContext(box.main, "app-session", noEnv), "from the app\n");
  });
});

describe("install", () => {
  it("adds hooks once and keeps unrelated settings", () => {
    const file = path.join(box.home, ".claude", "settings.json");
    writeFileSyncDeep(
      file,
      JSON.stringify({
        model: "opus",
        hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] },
      }),
    );
    assert.equal(installHooks({ agent: "claude", home: box.home }).changed, true);
    assert.equal(installHooks({ agent: "claude", home: box.home }).changed, false);
    const config = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(config.model, "opus");
    assert.deepEqual(
      config.hooks.Stop.flatMap((group: { hooks: { command: string }[] }) =>
        group.hooks.map((hook) => hook.command),
      ),
      ["say done", "agctx hook --agent claude"],
    );
    assert.equal(config.hooks.UserPromptSubmit[0].hooks[0].command, "agctx hook --agent claude");
  });

  it("writes Codex hooks.json", () => {
    const result = installHooks({ agent: "codex", home: box.home, command: "node /x/cli.mjs" });
    assert.ok(result.file.endsWith("hooks.json"));
    const config = JSON.parse(readFileSync(result.file, "utf8"));
    assert.equal(
      config.hooks.UserPromptSubmit[0].hooks[0].command,
      "node /x/cli.mjs hook --agent codex",
    );
  });
});

function writeFileSyncDeep(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}
