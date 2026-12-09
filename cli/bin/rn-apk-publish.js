#!/usr/bin/env node

import { runCli } from '../src/index.js';

runCli().catch((err) => {
  console.error(`\n  ✖ ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
