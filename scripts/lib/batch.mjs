import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT_DIR,
  SCHEMA_PATH,
  formatCents,
  runActualJson,
} from './env.mjs';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function loadSchema() {
  if (!fs.existsSync(SCHEMA_PATH)) {
    throw new Error(
      `Schema cache not found at .cache/schema.json. Run "npm run sync-schema" first.`
    );
  }
  return JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
}

export function loadBatchFile(batchArg) {
  if (!batchArg) {
    throw new Error(
      'Missing staged batch file path. Example: npm run preview-batch -- invoices/staged/my-statement.json'
    );
  }
  const absPath = path.isAbsolute(batchArg)
    ? batchArg
    : path.resolve(ROOT_DIR, batchArg);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Batch file not found: ${absPath}`);
  }
  const batch = JSON.parse(fs.readFileSync(absPath, 'utf8'));
  return { absPath, batch };
}

function shiftDate(dateStr, deltaDays) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Validate a staged batch against the live Actual schema.
 */
export function validateBatch(batch, schema) {
  const errors = [];
  const warnings = [];
  const needsReview = [];

  const accountById = new Map(schema.accounts.map((a) => [a.id, a]));
  const transferPayeeById = new Map(
    (schema.transferPayees ?? []).map((p) => [p.id, p])
  );
  const categoryById = new Map();
  for (const group of schema.categoryGroups) {
    for (const cat of group.categories) {
      categoryById.set(cat.id, { ...cat, groupName: group.name });
    }
  }

  if (!batch || typeof batch !== 'object') {
    errors.push('Batch JSON must be an object.');
    return { errors, warnings, needsReview, payload: [], summary: null };
  }

  const account = accountById.get(batch.account_id);
  if (!account) {
    errors.push(
      `Unknown account_id "${batch.account_id}". Run "npm run sync-schema" and use a live account UUID.`
    );
  } else if (account.closed) {
    warnings.push(`Account "${account.name}" is marked closed in Actual.`);
  }

  if (!Array.isArray(batch.transactions) || batch.transactions.length === 0) {
    errors.push('Batch "transactions" must be a non-empty array.');
    return { errors, warnings, needsReview, payload: [], summary: null };
  }

  const payload = [];
  const rows = [];
  const occurrenceCounts = new Map();
  const categoryTotals = new Map();
  let totalCents = 0;
  let minDate = null;
  let maxDate = null;

  batch.transactions.forEach((tx, idx) => {
    const row = idx + 1;

    if (!tx || typeof tx !== 'object') {
      errors.push(`Row ${row}: transaction must be an object.`);
      return;
    }

    if (typeof tx.date !== 'string' || !DATE_RE.test(tx.date)) {
      errors.push(`Row ${row}: invalid date "${tx.date}" (expected YYYY-MM-DD).`);
    } else {
      if (!minDate || tx.date < minDate) minDate = tx.date;
      if (!maxDate || tx.date > maxDate) maxDate = tx.date;
    }

    if (!Number.isInteger(tx.amount)) {
      errors.push(
        `Row ${row}: amount must be an integer in cents (e.g. -1250 for -$12.50), got ${JSON.stringify(tx.amount)}.`
      );
    } else {
      totalCents += tx.amount;
    }

    const transferPayee = tx.payee ? transferPayeeById.get(tx.payee) : null;
    const isTransfer = Boolean(transferPayee);

    const payeeLabel = (
      tx.payee_name ||
      tx.imported_payee ||
      transferPayee?.name ||
      ''
    ).trim();
    if (!payeeLabel) {
      errors.push(`Row ${row}: missing payee_name, imported_payee, or transfer payee.`);
    }

    let resolvedCategoryName = isTransfer ? 'Transfer (no category)' : 'Uncategorized';
    if (tx.category !== null && tx.category !== undefined && tx.category !== '') {
      const cat = categoryById.get(tx.category);
      if (!cat) {
        errors.push(
          `Row ${row} (${payeeLabel}): unknown category UUID "${tx.category}".`
        );
      } else {
        resolvedCategoryName = `${cat.groupName} / ${cat.name}`;
        if (
          tx.category_name &&
          tx.category_name.toLowerCase() !== cat.name.toLowerCase()
        ) {
          warnings.push(
            `Row ${row} (${payeeLabel}): category_name "${tx.category_name}" does not match live Actual category "${cat.name}" for UUID ${tx.category}.`
          );
        }
      }
    }

    const confidence =
      tx.confidence ?? (tx.category || isTransfer ? 'high' : 'needs_review');
    if (confidence !== 'high' || (!tx.category && !isTransfer)) {
      needsReview.push({
        row,
        date: tx.date,
        amount: tx.amount,
        payee: payeeLabel,
        category: resolvedCategoryName,
        confidence,
        reason: tx.reason || (!tx.category ? 'Uncategorized' : 'Flagged for review'),
      });
    }

    const catStats = categoryTotals.get(resolvedCategoryName) ?? {
      count: 0,
      cents: 0,
    };
    catStats.count += 1;
    catStats.cents += Number.isInteger(tx.amount) ? tx.amount : 0;
    categoryTotals.set(resolvedCategoryName, catStats);

    // Deterministic fallback imported_id for idempotent re-imports
    const sigKey = `${tx.date}|${tx.amount}|${payeeLabel.toLowerCase()}`;
    const occ = (occurrenceCounts.get(sigKey) ?? 0) + 1;
    occurrenceCounts.set(sigKey, occ);
    const defaultImportedId =
      'ai-' +
      crypto
        .createHash('sha256')
        .update(`${batch.account_id}|${sigKey}|${occ}`)
        .digest('hex')
        .slice(0, 20);

    const cleanTx = {
      date: tx.date,
      amount: tx.amount,
      imported_id: tx.imported_id || defaultImportedId,
      cleared: tx.cleared ?? true,
    };
    if (isTransfer) {
      cleanTx.payee = tx.payee;
      if (tx.imported_payee) cleanTx.imported_payee = tx.imported_payee;
    } else {
      cleanTx.payee_name = tx.payee_name || tx.imported_payee;
      cleanTx.imported_payee = tx.imported_payee || tx.payee_name;
    }
    if (tx.category) cleanTx.category = tx.category;
    if (tx.notes) cleanTx.notes = tx.notes;
    if (Array.isArray(tx.subtransactions)) {
      cleanTx.subtransactions = tx.subtransactions;
    }

    payload.push(cleanTx);
    rows.push({
      row,
      date: tx.date,
      amount: tx.amount,
      payee: payeeLabel,
      category: resolvedCategoryName,
      confidence,
      notes: tx.notes || '',
      reason: tx.reason || '',
    });
  });

  if (
    batch.statement_ending_balance_cents !== undefined &&
    batch.statement_ending_balance_cents !== null &&
    !Number.isInteger(batch.statement_ending_balance_cents)
  ) {
    errors.push(
      `statement_ending_balance_cents must be an integer in cents, got ${JSON.stringify(batch.statement_ending_balance_cents)}.`
    );
  }

  if (
    batch.expected_total_cents !== undefined &&
    batch.expected_total_cents !== null
  ) {
    if (!Number.isInteger(batch.expected_total_cents)) {
      errors.push(
        `expected_total_cents must be an integer in cents, got ${JSON.stringify(batch.expected_total_cents)}.`
      );
    } else if (batch.expected_total_cents !== totalCents) {
      errors.push(
        `Total mismatch: staged rows sum to ${formatCents(totalCents)} (${totalCents}), ` +
          `but expected_total_cents is ${formatCents(batch.expected_total_cents)} (${batch.expected_total_cents}).`
      );
    }
  }

  return {
    errors,
    warnings,
    needsReview,
    payload,
    summary: {
      accountName: account ? account.name : batch.account_id,
      rowCount: batch.transactions.length,
      totalCents,
      minDate,
      maxDate,
      rows,
      statementEndingBalanceCents:
        Number.isInteger(batch.statement_ending_balance_cents)
          ? batch.statement_ending_balance_cents
          : null,
      categoryTotals: [...categoryTotals.entries()].sort(
        (a, b) => a[1].cents - b[1].cents
      ),
    },
  };
}

/**
 * Fetch live account balance in integer cents from Actual.
 */
export function getAccountBalance(accountId, cutoff = null) {
  const args = ['accounts', 'balance', accountId];
  if (cutoff) {
    args.push('--cutoff', cutoff);
  }
  const res = runActualJson(args);
  if (res && typeof res.balance === 'number') {
    return res.balance;
  }
  return null;
}

/**
 * Check existing Actual transactions in the same date window for potential duplicates.
 */
export function findPotentialDuplicates(accountId, payload, minDate, maxDate) {
  if (!minDate || !maxDate) return [];
  const start = shiftDate(minDate, -1);
  const end = shiftDate(maxDate, 1);

  const existing =
    runActualJson([
      'transactions',
      'list',
      '--account',
      accountId,
      '--start',
      start,
      '--end',
      end,
    ]) ?? [];

  const byImportedId = new Set(
    existing.map((t) => t.imported_id).filter(Boolean)
  );
  const byDateAmount = new Map();
  for (const t of existing) {
    const key = `${t.date}|${t.amount}`;
    if (!byDateAmount.has(key)) byDateAmount.set(key, []);
    byDateAmount.get(key).push(t);
  }

  const duplicates = [];
  payload.forEach((tx, idx) => {
    const row = idx + 1;
    if (tx.imported_id && byImportedId.has(tx.imported_id)) {
      duplicates.push({
        row,
        kind: 'exact_imported_id',
        date: tx.date,
        amount: tx.amount,
        payee: tx.payee_name,
        detail: `Matches existing imported_id "${tx.imported_id}"`,
      });
      return;
    }
    const matches = byDateAmount.get(`${tx.date}|${tx.amount}`);
    if (matches && matches.length > 0) {
      duplicates.push({
        row,
        kind: 'same_date_amount',
        date: tx.date,
        amount: tx.amount,
        payee: tx.payee_name,
        detail: `Existing transaction on ${tx.date} for ${formatCents(tx.amount)} (${matches[0].imported_payee || matches[0].payee || 'unknown payee'})`,
      });
    }
  });

  return duplicates;
}
