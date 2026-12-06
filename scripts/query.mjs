#!/usr/bin/env node
import {
  assertConfigured,
  formatCents,
  runActualJson,
} from './lib/env.mjs';

function parseArgs(argv) {
  const opts = {
    start: null,
    end: null,
    category: null,
    payee: null,
    account: null,
    uncategorized: false,
    groupBy: null,
    limit: 50,
    format: 'table',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--start') opts.start = argv[++i];
    else if (arg === '--end') opts.end = argv[++i];
    else if (arg === '--category') opts.category = argv[++i];
    else if (arg === '--payee') opts.payee = argv[++i];
    else if (arg === '--account') opts.account = argv[++i];
    else if (arg === '--uncategorized') opts.uncategorized = true;
    else if (arg === '--group-by') opts.groupBy = argv[++i];
    else if (arg === '--limit') opts.limit = Number(argv[++i]);
    else if (arg === '--format') opts.format = argv[++i];
    else if (arg === '-h' || arg === '--help') {
      console.log(`Usage: npm run query -- [options]

Options:
  --start YYYY-MM-DD             Start date (inclusive)
  --end YYYY-MM-DD               End date (inclusive)
  --category <text>              Case-insensitive category substring filter
  --payee <text>                 Case-insensitive payee substring filter
  --account <text>               Case-insensitive account substring filter
  --uncategorized                Only include transactions with no category
  --group-by <field>             Aggregate by: category, month, payee, account
  --limit <n>                    Max rows for non-grouped output (default: 50)
  --format <table|json>          Output format (default: table)
`);
      process.exit(0);
    }
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  assertConfigured();

  // Exclude split parent rows to avoid double-counting split transactions.
  const filter = { is_parent: false };
  if (opts.start && opts.end) {
    filter.$and = [
      { date: { $gte: opts.start } },
      { date: { $lte: opts.end } },
    ];
  } else if (opts.start) {
    filter.date = { $gte: opts.start };
  } else if (opts.end) {
    filter.date = { $lte: opts.end };
  }

  const queryObj = {
    table: 'transactions',
    select: [
      'id',
      'date',
      'amount',
      'payee.name',
      'category.name',
      'account.name',
      'notes',
    ],
    filter,
    orderBy: [{ date: 'desc' }],
  };

  const raw =
    runActualJson(['query', 'run', '--file', '-'], {
      stdin: JSON.stringify(queryObj),
    }) ?? [];

  const rows = (Array.isArray(raw) ? raw : raw.data ?? []).filter((r) => {
    const cat = r['category.name'] || '';
    const payee = r['payee.name'] || '';
    const account = r['account.name'] || '';

    if (opts.uncategorized && cat) return false;
    if (opts.category && !cat.toLowerCase().includes(opts.category.toLowerCase())) {
      return false;
    }
    if (opts.payee && !payee.toLowerCase().includes(opts.payee.toLowerCase())) {
      return false;
    }
    if (opts.account && !account.toLowerCase().includes(opts.account.toLowerCase())) {
      return false;
    }
    return true;
  });

  const grandTotal = rows.reduce((sum, r) => sum + (r.amount || 0), 0);

  if (opts.groupBy) {
    const groups = new Map();
    for (const r of rows) {
      let key = '(none)';
      if (opts.groupBy === 'category') key = r['category.name'] || 'Uncategorized';
      else if (opts.groupBy === 'payee') key = r['payee.name'] || '(no payee)';
      else if (opts.groupBy === 'account') key = r['account.name'] || '(no account)';
      else if (opts.groupBy === 'month') key = (r.date || '').slice(0, 7) || '(no date)';
      else {
        throw new Error(
          `Unsupported --group-by "${opts.groupBy}". Use: category, month, payee, account.`
        );
      }

      const g = groups.get(key) ?? { key, count: 0, totalCents: 0 };
      g.count += 1;
      g.totalCents += r.amount || 0;
      groups.set(key, g);
    }

    const sorted = [...groups.values()].sort((a, b) =>
      opts.groupBy === 'month'
        ? a.key.localeCompare(b.key)
        : a.totalCents - b.totalCents
    );

    if (opts.format === 'json') {
      console.log(
        JSON.stringify(
          {
            rowCount: rows.length,
            grandTotalCents: grandTotal,
            grandTotalFormatted: formatCents(grandTotal),
            groups: sorted.map((g) => ({
              ...g,
              totalFormatted: formatCents(g.totalCents),
            })),
          },
          null,
          2
        )
      );
      return;
    }

    console.log(
      `Grouped by ${opts.groupBy} (${rows.length} transactions, net ${formatCents(grandTotal)}):\n`
    );
    for (const g of sorted) {
      console.log(
        `  ${g.key.padEnd(32)} | ${String(g.count).padStart(4)} tx | ${formatCents(g.totalCents).padStart(12)}`
      );
    }
    return;
  }

  const sliced = rows.slice(0, opts.limit);
  if (opts.format === 'json') {
    console.log(
      JSON.stringify(
        {
          totalMatched: rows.length,
          shown: sliced.length,
          grandTotalCents: grandTotal,
          grandTotalFormatted: formatCents(grandTotal),
          transactions: sliced,
        },
        null,
        2
      )
    );
    return;
  }

  console.log(
    `Matched ${rows.length} transaction(s) (showing ${sliced.length}, net ${formatCents(grandTotal)}):\n`
  );
  for (const r of sliced) {
    const date = (r.date || '').padEnd(10);
    const amt = formatCents(r.amount || 0).padStart(11);
    const payee = (r['payee.name'] || '(no payee)').slice(0, 26).padEnd(26);
    const cat = (r['category.name'] || 'Uncategorized').slice(0, 22).padEnd(22);
    const acc = (r['account.name'] || '').slice(0, 18);
    console.log(`  ${date} | ${amt} | ${payee} | ${cat} | ${acc}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
