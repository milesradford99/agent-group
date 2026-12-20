// Bundles the CLI into dist/agctx.mjs and the library into the Orca plugin's worker folder.
// Uses Bun's bundler when available; both outputs are plain Node ESM with no dependencies.

import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pluginWorker = path.resolve(root, "../../plugins/orca/worker");

function bundle(entry: string, outfile: string): void {
  mkdirSync(path.dirname(outfile), { recursive: true });
  execFileSync("bun", ["build", entry, "--target=node", "--format=esm", `--outfile=${outfile}`], {
    cwd: root,
    stdio: "inherit",
  });
}

const cli = path.join(root, "dist/agctx.mjs");
bundle("src/cli.ts", cli);
const body = readFileSync(cli, "utf8").replace(/^#!.*\n/, "");
writeFileSync(cli, `#!/usr/bin/env node\n${body}`);
chmodSync(cli, 0o755);

bundle("src/index.ts", path.join(pluginWorker, "agctx.mjs"));
