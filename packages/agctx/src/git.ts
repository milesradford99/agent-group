// FILE: git.ts
// Purpose: Run git synchronously with a scrubbed environment so outer repository variables never leak in.

import { execFileSync } from "node:child_process";

const SCRUBBED_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_PREFIX",
] as const;

const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

export interface GitResult {
  readonly ok: boolean;
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function runGit(cwd: string, args: readonly string[]): GitResult {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  for (const name of SCRUBBED_ENV) delete env[name];
  try {
    const stdout = execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      env,
      maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, status: 0, stdout, stderr: "" };
  } catch (error) {
    const failure = error as { status?: number | null; stdout?: string; stderr?: string };
    if (typeof failure.status !== "number") throw error;
    return {
      ok: false,
      status: failure.status,
      stdout: failure.stdout ?? "",
      stderr: failure.stderr ?? "",
    };
  }
}

/** Runs git and returns trimmed stdout, throwing with git's message on failure. */
export function git(cwd: string, args: readonly string[]): string {
  const result = runGit(cwd, args);
  if (!result.ok) {
    const message = result.stderr.trim() || `git ${args.join(" ")} exited with ${result.status}`;
    throw new Error(message);
  }
  return result.stdout.trim();
}

/** Runs a git predicate: exit 0 is true, exit 1 is false, anything else throws. */
export function gitQuiet(cwd: string, args: readonly string[]): boolean {
  const result = runGit(cwd, args);
  if (result.ok) return true;
  if (result.status === 1) return false;
  throw new Error(result.stderr.trim() || `git ${args.join(" ")} exited with ${result.status}`);
}

export const NO_SIGN_COMMIT = [
  "-c",
  "commit.gpgSign=false",
  "commit",
  "--no-gpg-sign",
  "--no-verify",
];
