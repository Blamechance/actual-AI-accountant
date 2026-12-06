#!/usr/bin/env node
import fs from 'node:fs';
import api from '@actual-app/api';
import {
  CACHE_DIR,
  SCHEMA_PATH,
  assertConfigured,
} from './lib/env.mjs';

async function main() {
  assertConfigured();

  const dataDir = process.env.ACTUAL_DATA_DIR;
  fs.mkdirSync(dataDir, { recursive: true });

  await api.init({
    dataDir,
    serverURL: process.env.ACTUAL_SERVER_URL,
    password: process.env.ACTUAL_PASSWORD,
  });

  try {
    const downloadOpts = process.env.ACTUAL_ENCRYPTION_PASSWORD
      ? { password: process.env.ACTUAL_ENCRYPTION_PASSWORD }
      : undefined;
    await api.downloadBudget(process.env.ACTUAL_SYNC_ID, downloadOpts);

    const [accounts, categoryGroups, categories, payees] = await Promise.all([
      api.getAccounts(),
      api.getCategoryGroups(),
      api.getCategories(),
      api.getPayees(),
    ]);

    const categoriesByGroup = new Map();
    for (const cat of categories) {
      if (cat.hidden) continue;
      const groupId = cat.group_id ?? 'ungrouped';
      if (!categoriesByGroup.has(groupId)) categoriesByGroup.set(groupId, []);
      categoriesByGroup.get(groupId).push({
        id: cat.id,
        name: cat.name,
        is_income: Boolean(cat.is_income),
      });
    }

    const schema = {
      syncedAt: new Date().toISOString(),
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        offbudget: Boolean(a.offbudget),
        closed: Boolean(a.closed),
      })),
      categoryGroups: categoryGroups
        .filter((g) => !g.hidden)
        .map((g) => ({
          id: g.id,
          name: g.name,
          is_income: Boolean(g.is_income),
          categories: categoriesByGroup.get(g.id) ?? [],
        })),
      transferPayees: payees
        .filter((p) => Boolean(p.transfer_acct))
        .map((p) => ({
          id: p.id,
          name: p.name,
          transfer_acct: p.transfer_acct,
        })),
      payees: payees
        .filter((p) => !p.transfer_acct && p.name)
        .slice(0, 100)
        .map((p) => ({
          id: p.id,
          name: p.name,
        })),
    };

    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(SCHEMA_PATH, JSON.stringify(schema, null, 2) + '\n', 'utf8');

    const openAccounts = schema.accounts.filter((a) => !a.closed);
    const totalCategories = schema.categoryGroups.reduce(
      (sum, g) => sum + g.categories.length,
      0
    );

    console.log(`Synced Actual Budget schema to .cache/schema.json`);
    console.log(`  Open accounts:   ${openAccounts.length} (${schema.accounts.length} total)`);
    console.log(`  Category groups: ${schema.categoryGroups.length}`);
    console.log(`  Categories:      ${totalCategories}`);
    console.log(`  Payees cached:   ${schema.payees.length}`);
  } finally {
    await api.shutdown();
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
