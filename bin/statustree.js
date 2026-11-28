#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const builtEntry = path.resolve(here, "../dist/cli/cli/index.js");

if (fs.existsSync(builtEntry)) {
  await import(pathToFileURL(builtEntry).href);
} else {
  console.error("StatusTree CLI is not built yet. Run `pnpm build` first, or use `pnpm st ...`.");
  process.exit(1);
}
