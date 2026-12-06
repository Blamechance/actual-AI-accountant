#!/usr/bin/env node
import {
  assertConfigured,
  formatCents,
  runActual,
} from './lib/env.mjs';
import {
  findPotentialDuplicates,
  getAccountBalance,
  loadBatchFile,
  loadSchema,
  validateBatch,
} from './lib/batch.mjs';

function main() {
  assertConfigured();
  const args = process.argv.slice(2);
  const showAll = args.includes('--all');
  const batchArg = args.find((a) => !a.startsWith('--'));

  const { absPath, batch } = loadBatchFile(batchArg);
  const schema = loadSchema();

  const { errors, warnings, needsReview, payload, summary } = validateBatch(
    batch,
    schema
  );

  console.log(`=== Batch Preview: ${absPath} ===`);
  if (summary) {
    console.log(`Account:     ${summary.accountName} (${batch.account_id})`);
    console.log(`Source file: ${batch.source_file || '(none specified)'}`);
    console.log(`Rows:        ${summary.rowCount}`);
    console.log(`Date range:  ${summary.minDate} to ${summary.maxDate}`);
    console.log(`Batch net:   ${formatCents(summary.totalCents)}`);
  }

  if (errors.length > 0) {
    console.log(`\nERRORS (${errors.length}):`);
    for (const err of errors) console.log(`  - ${err}`);
    process.exit(1);
  }

  if (warnings.length > 0) {
    console.log(`\nWARNINGS (${warnings.length}):`);
    for (const w of warnings) console.log(`  - ${w}`);
  }

  // Balance reconciliation preview (using maxDate cutoff if a statement ending balance is provided)
  const cutoff =
    summary.statementEndingBalanceCents !== null ? summary.maxDate : null;
  const currentBalance = getAccountBalance(batch.account_id, cutoff);
  if (currentBalance !== null) {
    const projectedBalance = currentBalance + summary.totalCents;
    const cutoffLabel = cutoff ? ` (as of ${cutoff})` : '';
    console.log(`\nBalance Reconciliation (Projected${cutoffLabel}):`);
    console.log(`  Current Actual balance:    ${formatCents(currentBalance)}`);
    console.log(`  Batch net change:          ${formatCents(summary.totalCents)}`);
    console.log(`  Projected Actual balance:  ${formatCents(projectedBalance)}`);
    if (summary.statementEndingBalanceCents !== null) {
      const diff = projectedBalance - summary.statementEndingBalanceCents;
      console.log(
        `  Statement ending balance:  ${formatCents(summary.statementEndingBalanceCents)}`
      );
      if (diff === 0) {
        console.log(`  Reconciliation status:     RECONCILED ($0.00 diff)`);
      } else {
        console.log(
          `  Reconciliation status:     DISCREPANCY of ${formatCents(diff)} (projected - statement)`
        );
      }
    }
  }

  console.log('\nCategory Breakdown:');
  for (const [catName, stats] of summary.categoryTotals) {
    console.log(
      `  - ${catName}: ${stats.count} tx, ${formatCents(stats.cents)}`
    );
  }

  if (showAll) {
    console.log(`\nALL TRANSACTIONS (${summary.rows.length}):`);
    for (const r of summary.rows) {
      const flag = r.confidence === 'high' ? 'ok    ' : 'REVIEW';
      const rowNum = String(r.row).padStart(3);
      const amt = formatCents(r.amount).padStart(11);
      const payee = r.payee.slice(0, 26).padEnd(26);
      const cat = r.category.slice(0, 28).padEnd(28);
      console.log(`  #${rowNum} [${flag}] | ${r.date} | ${amt} | ${payee} | ${cat}`);
    }
  }

  if (needsReview.length > 0) {
    console.log(`\nNEEDS REVIEW (${needsReview.length}):`);
    for (const item of needsReview) {
      console.log(
        `  - Row ${item.row} | ${item.date} | ${formatCents(item.amount)} | ${item.payee} -> ${item.category} (${item.reason})`
      );
    }
  } else {
    console.log('\nNEEDS REVIEW: 0 (all rows marked high confidence)');
  }

  const duplicates = findPotentialDuplicates(
    batch.account_id,
    payload,
    summary.minDate,
    summary.maxDate
  );
  if (duplicates.length > 0) {
    console.log(`\nPOTENTIAL DUPLICATES (${duplicates.length}):`);
    for (const d of duplicates) {
      console.log(
        `  - Row ${d.row} [${d.kind}] | ${d.date} | ${formatCents(d.amount)} | ${d.payee}: ${d.detail}`
      );
    }
  } else {
    console.log('\nPOTENTIAL DUPLICATES: 0');
  }

  console.log('\nActual CLI --dry-run output:');
  const dryRun = runActual(
    [
      '--format',
      'json',
      'transactions',
      'import',
      '--account',
      batch.account_id,
      '--file',
      '-',
      '--dry-run',
    ],
    { stdin: JSON.stringify(payload) }
  );

  if (dryRun.stdout) console.log(dryRun.stdout.trim());
  if (dryRun.stderr) console.error(dryRun.stderr.trim());
  if (dryRun.status !== 0) {
    process.exit(dryRun.status ?? 1);
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
