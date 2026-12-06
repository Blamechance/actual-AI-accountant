#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT_DIR,
  assertConfigured,
  formatCents,
  runActual,
} from './lib/env.mjs';
import {
  getAccountBalance,
  loadBatchFile,
  loadSchema,
  validateBatch,
} from './lib/batch.mjs';

function moveToProcessed(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const processedDir = path.join(ROOT_DIR, 'invoices', 'processed');
  fs.mkdirSync(processedDir, { recursive: true });

  const base = path.basename(filePath);
  let dest = path.join(processedDir, base);
  if (fs.existsSync(dest)) {
    const ext = path.extname(base);
    const stem = path.basename(base, ext);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    dest = path.join(processedDir, `${stem}-${stamp}${ext}`);
  }
  fs.renameSync(filePath, dest);
  return path.relative(ROOT_DIR, dest);
}

function main() {
  assertConfigured();
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const batchArg = args.find((a) => !a.startsWith('--'));

  const { absPath, batch } = loadBatchFile(batchArg);
  const schema = loadSchema();
  const { errors, needsReview, payload, summary } = validateBatch(
    batch,
    schema
  );

  if (errors.length > 0) {
    console.error(`Cannot commit: ${errors.length} validation error(s):`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  if (needsReview.length > 0 && !force) {
    console.error(
      `Cannot commit: ${needsReview.length} row(s) are still marked needs_review or uncategorized.\n` +
        `Resolve them in ${path.relative(ROOT_DIR, absPath)}, or pass --force if you intentionally want to import them as-is.`
    );
    process.exit(1);
  }

  const cutoff =
    summary.statementEndingBalanceCents !== null ? summary.maxDate : null;
  const balanceBefore = getAccountBalance(batch.account_id, cutoff);

  console.log(
    `Importing ${summary.rowCount} transaction(s) (${formatCents(summary.totalCents)}) into "${summary.accountName}"...`
  );

  const result = runActual(
    [
      '--format',
      'json',
      'transactions',
      'import',
      '--account',
      batch.account_id,
      '--file',
      '-',
    ],
    { stdin: JSON.stringify(payload) }
  );

  if (result.stdout) console.log(result.stdout.trim());
  if (result.stderr) console.error(result.stderr.trim());
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }

  const balanceAfter = getAccountBalance(batch.account_id, cutoff);
  if (balanceBefore !== null && balanceAfter !== null) {
    const actualDelta = balanceAfter - balanceBefore;
    const cutoffLabel = cutoff ? ` (as of ${cutoff})` : '';
    console.log(`\nPost-Commit Balance Reconciliation${cutoffLabel}:`);
    console.log(`  Balance before:            ${formatCents(balanceBefore)}`);
    console.log(`  Balance after:             ${formatCents(balanceAfter)}`);
    console.log(
      `  Actual change applied:     ${formatCents(actualDelta)} (batch net: ${formatCents(summary.totalCents)})`
    );
    if (summary.statementEndingBalanceCents !== null) {
      const diff = balanceAfter - summary.statementEndingBalanceCents;
      console.log(
        `  Statement ending balance:  ${formatCents(summary.statementEndingBalanceCents)}`
      );
      if (diff === 0) {
        console.log(`  Reconciliation status:     RECONCILED ($0.00 diff)`);
      } else {
        console.log(
          `  Reconciliation status:     DISCREPANCY of ${formatCents(diff)} (actual - statement)`
        );
      }
    }
  }

  // Archive source invoice(s) (if in invoices/inbox) and staged batch JSON
  const sourceFiles = [
    ...(batch.source_file ? [batch.source_file] : []),
    ...(Array.isArray(batch.source_files) ? batch.source_files : []),
  ];
  const inboxDir = path.join(ROOT_DIR, 'invoices', 'inbox');
  for (const sf of new Set(sourceFiles)) {
    const srcAbs = path.isAbsolute(sf) ? sf : path.resolve(ROOT_DIR, sf);
    if (srcAbs.startsWith(inboxDir) && fs.existsSync(srcAbs)) {
      const movedSrc = moveToProcessed(srcAbs);
      if (movedSrc) console.log(`Archived source invoice -> ${movedSrc}`);
    }
  }

  const stagedDir = path.join(ROOT_DIR, 'invoices', 'staged');
  if (absPath.startsWith(stagedDir) && fs.existsSync(absPath)) {
    const movedBatch = moveToProcessed(absPath);
    if (movedBatch) console.log(`Archived staged batch  -> ${movedBatch}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
