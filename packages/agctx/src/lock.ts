// FILE: lock.ts
// Purpose: A cross-process directory lock so parallel worktrees never race on Context Git.

import { mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const LOCK_NAME = ".agctx.lock";
const WAIT_MS = 15_000;
const STALE_MS = 60_000;
const POLL_MS = 25;

const sleeper = new Int32Array(new SharedArrayBuffer(4));

function sleep(ms: number): void {
  Atomics.wait(sleeper, 0, 0, ms);
}

export function withStoreLock<T>(storeDir: string, action: () => T): T {
  const lockPath = path.join(storeDir, LOCK_NAME);
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    try {
      mkdirSync(lockPath);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (isStale(lockPath)) {
        rmSync(lockPath, { recursive: true, force: true });
        continue;
      }
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${lockPath}`);
      sleep(POLL_MS);
    }
  }
  try {
    return action();
  } finally {
    rmSync(lockPath, { recursive: true, force: true });
  }
}

function isStale(lockPath: string): boolean {
  try {
    return Date.now() - statSync(lockPath).mtimeMs > STALE_MS;
  } catch {
    return false;
  }
}
