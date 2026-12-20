// Runs with Orca's own test kit: `orca plugin test plugins/orca` (after building agctx).
// The worker and panel run as Orca runs them, against a mock host and a real Git repository.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, assert, beforeEach, mockHost, mount, mountWorker, test } from "orca/testing";

import * as panel from "../src/panel";
import * as lib from "../worker/agctx.mjs";
import * as main from "../worker/main";

let root: string;
let repo: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  }).trim();
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "agctx-orca-")));
  repo = path.join(root, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function hostFor(workspaces: { id: string; path: string; branch: string }[], focused: string) {
  const focus = workspaces.find((workspace) => workspace.id === focused)!;
  return mockHost({
    results: {
      "workspace.readContext": {
        workspaceId: focus.id,
        branch: focus.branch,
        displayName: focus.id,
        terminals: [],
      },
      "workspace.list": {
        workspaces: workspaces.map((workspace) => ({
          id: workspace.id,
          kind: "worktree",
          name: workspace.id,
          project: "repo",
          projectId: "repo",
          path: workspace.path,
          branch: workspace.branch,
          hostId: "local",
        })),
        truncated: false,
      },
      "agent.launch": { terminalId: "term-1" },
      "editor.open": { opened: true },
    },
  });
}

test("worker enables a repository and reports the Session", async () => {
  const host = hostFor([{ id: "wt-main", path: repo, branch: "main" }], "wt-main");
  const worker = await mountWorker(main, { host });
  const before = (await worker.request("state", {})) as { kind: string };
  assert.equal(before.kind, "not-initialized");

  const ready = (await worker.request("init", {})) as {
    kind: string;
    sessionId: string;
    contextPath: string;
  };
  assert.equal(ready.kind, "ready");
  assert.equal(ready.sessionId, "main");
  assert.equal(ready.contextPath, path.join(repo, ".agent-group/sessions/main/context.md"));
  assert.ok(host.callsOf("statusBar.update").length > 0);
  assert.deepEqual(worker.refusals, []);
  await worker.deactivate();
});

test("worker shows other worktrees' context changes until they are seen", async () => {
  const login = path.join(root, "login");
  git(repo, "worktree", "add", "-q", "-b", "feature/login", login);
  const host = hostFor(
    [
      { id: "wt-main", path: repo, branch: "main" },
      { id: "wt-login", path: login, branch: "feature/login" },
    ],
    "wt-main",
  );
  const worker = await mountWorker(main, { host });
  await worker.request("init", {});

  const turn = lib.prepareTurn({ cwd: login, agent: "codex", transcriptPath: null })!;
  writeFileSync(turn.contextPath, "Decided: OAuth with PKCE\n");
  lib.finishTurn({ cwd: login });

  const state = (await worker.request("state", {})) as {
    unseen: { sessions: string[] }[];
    sessions: { id: string }[];
  };
  assert.deepEqual(
    state.unseen.map((commit) => commit.sessions),
    [["feature__login"]],
  );
  assert.deepEqual(
    state.sessions.map((session) => session.id),
    ["feature__login", "main"],
  );
  const bar = host.callsOf("statusBar.update").at(-1) as { tone: string; text: string };
  assert.equal(bar.tone, "accent");
  assert.match(bar.text, /1 updated/);

  const other = (await worker.request("session.read", { sessionId: "feature__login" })) as {
    text: string;
  };
  assert.equal(other.text, "Decided: OAuth with PKCE\n");
  const seen = (await worker.request("seen", {})) as { unseen: unknown[] };
  assert.deepEqual(seen.unseen, []);
  assert.deepEqual(worker.refusals, []);
  await worker.deactivate();
});

test("worker hands the Session to another agent with a pointer to its context", async () => {
  const host = hostFor([{ id: "wt-main", path: repo, branch: "main" }], "wt-main");
  const worker = await mountWorker(main, { host });
  await worker.request("init", {});
  await worker.request("handoff", { agent: "claude" });
  const launch = host.callsOf("agent.launch")[0] as {
    workspaceId: string;
    agent: string;
    prompt: string;
  };
  assert.equal(launch.workspaceId, "wt-main");
  assert.equal(launch.agent, "claude");
  assert.match(launch.prompt, /\.agent-group\/sessions\/main\/context\.md/);
  await worker.request("context.open", {});
  assert.deepEqual(host.callsOf("editor.open"), [
    { workspaceId: "wt-main", path: path.join(".agent-group", "sessions", "main", "context.md") },
  ]);
  assert.deepEqual(worker.refusals, []);
  await worker.deactivate();
});

test("panel enables the repository, then edits the context in place", async () => {
  const host = hostFor([{ id: "wt-main", path: repo, branch: "main" }], "wt-main");
  const worker = await mountWorker(main, { host });
  const view = await mount(panel, { host });
  await view.settled();
  assert.ok(view.find({ text: /Give this repository explicit Session context/ }));

  await view.press({ role: "button", text: "Enable Session context" });
  await view.settled();
  assert.ok(view.find({ type: "Heading", text: "main" }));
  assert.match(JSON.stringify(view.tree()), /"title":"No context yet"/);

  await view.press({ role: "button", text: "Edit here" });
  await view.type({ label: "context.md" }, "# Goal\nShip login\n", { replace: true });
  await view.press({ role: "button", text: "Save" });
  await view.settled();
  assert.equal(
    readFileSync(path.join(repo, ".agent-group/sessions/main/context.md"), "utf8"),
    "# Goal\nShip login\n",
  );
  assert.match(
    git(path.join(repo, ".agent-group"), "log", "-1", "--format=%s"),
    /Edit context for main from Orca/,
  );

  await view.select({ type: "Tabs" }, "history");
  assert.ok(view.find({ label: /Edit context for main from Orca/ }));
  assert.deepEqual(view.errors, []);
  assert.deepEqual(view.warnings, []);
  assert.deepEqual(view.refusals, []);
  await view.unmount();
  await worker.deactivate();
});
