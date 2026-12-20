import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export interface Sandbox {
  readonly root: string;
  readonly main: string;
  readonly home: string;
  worktree(name: string, branch: string): string;
  cleanup(): void;
}

export function sh(cwd: string, ...args: string[]): string {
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

export function sandbox(): Sandbox {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "agctx-")));
  const main = path.join(root, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  sh(main, "commit", "-q", "--allow-empty", "-m", "init");
  return {
    root,
    main,
    home: path.join(root, "home"),
    worktree(name, branch) {
      const target = path.join(root, name);
      sh(main, "worktree", "add", "-q", "-b", branch, target);
      return target;
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export const noEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? "" };
