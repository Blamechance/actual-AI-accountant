#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './lib/env.mjs';

const FILES = [
  ['.env.example', '.env'],
  ['context/categorization.example.md', 'context/categorization.md'],
  ['context/accounts.example.md', 'context/accounts.md'],
];

for (const [srcRel, destRel] of FILES) {
  const src = path.join(ROOT_DIR, srcRel);
  const dest = path.join(ROOT_DIR, destRel);

  if (fs.existsSync(dest)) {
    console.log(`  kept existing ${destRel}`);
    continue;
  }
  if (!fs.existsSync(src)) {
    console.error(`  missing template ${srcRel}`);
    process.exitCode = 1;
    continue;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  console.log(`  created ${destRel} from ${srcRel}`);
}

console.log('\nNext: fill in your Actual Budget details in .env, then run "npm run sync-schema".');
