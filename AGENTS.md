# AI Accountant — Agent Instructions

This repository is a vendor- and model-agnostic workspace for processing bank invoices into **Actual Budget**, answering natural-language financial questions, and reconciling monthly budgets.

## Hard Safety Guardrails

1. **Never mutate Actual Budget without explicit user approval.**
   - For imports: always run `npm run preview-batch -- <staged-file>` (which validates IDs, totals, balance reconciliation, duplicates, and runs Actual CLI `--dry-run`) and present the summary to the user first. Only run `npm run commit-batch -- <staged-file>` after explicit confirmation.
   - For rules, accounts, transaction edits, or budget-month updates: always present the exact proposed changes and wait for explicit confirmation before executing.
2. **Never invent account, transfer payee, or category UUIDs.**
   - Actual Budget is the single source of truth. Run `npm run sync-schema` and read `.cache/schema.json` to get live `accounts`, `categoryGroups`, and `transferPayees` UUIDs.
3. **Never expose secrets.**
   - Do not print `.env` contents or pass passwords on the command line. Always invoke Actual through `npm run ...` scripts, which load `.env` automatically.
4. **Never guess on ambiguous transactions.**
   - Mark uncertain transactions with `"confidence": "needs_review"` and explain why, so the user can clarify before commit.
5. **Amounts are integer cents.**
   - Expenses are negative integers (`-$12.50` = `-1250`), inflows/income are positive integers (`$100.00` = `10000`).

---

## Workflow 1: Importing & Categorizing Bank Invoices

When the user asks to process one or more files in `invoices/inbox/`:

1. **Refresh live schema & context**
   - Run `npm run sync-schema` to update `.cache/schema.json`.
   - Read `.cache/schema.json`, `context/categorization.md`, and `context/accounts.md`.
2. **Parse source invoice(s) deterministically**
   - For `.ofx` files (both OFX 1.x SGML and OFX 2.x XML), use:
     ```bash
     npm run parse-ofx -- invoices/inbox/*.ofx
     ```
   - Check existing Actual transactions in the same date range before staging so overlapping date ranges (e.g. a full-month export when the first half of the month is already imported) are skipped cleanly rather than duplicated.
   - Include amount and row index in `imported_id` (some banks reuse `<FITID>` on paired entries such as interest + bonus interest).
   - Compute `expected_total_cents` (sum of all staged rows) to catch any dropped or misread rows.
   - If the statement provides a real closing balance (ignore placeholder `<LEDGERBAL>0.00` values from banks that don't populate it), include `statement_ending_balance_cents` (integer cents) so `preview-batch` and `commit-batch` verify balance reconciliation.
3. **Handle transfers cleanly across accounts**
   - **On-budget transfers (between two Actual accounts):** Use Actual's native transfer payee from `.cache/schema.json` (`"payee": "<transfer-payee-uuid>"`, `"category": null`) on the **sending** account, and **omit the matching receiving leg** from the receiving account's batch (Actual auto-creates the linked receiving leg).
   - **Commit order:** When committing paired multi-account batches, commit sending accounts before receiving accounts so post-commit balance reconciliation reflects inbound transfers accurately.
   - **External inflows (accounts outside Actual, e.g. brokerage/RSUs/Revolut):** Categorize to an `Income` category (e.g. `Other Income`) or directly to a savings envelope—never to an expense category like `Internal Transfers`, which traps the cash inside an expense envelope instead of making it available to budget.
4. **Write a staged batch JSON** to `invoices/staged/<stem>.json`:
   ```json
   {
     "source_file": "invoices/inbox/example.ofx",
     "source_files": ["invoices/inbox/example-oct.ofx", "invoices/inbox/example-nov.ofx"],
     "account_id": "<live-account-uuid-from-schema>",
     "account_name": "Everyday Checking",
     "expected_total_cents": -4520,
     "statement_ending_balance_cents": 125480,
     "transactions": [
       {
         "date": "2026-11-05",
         "amount": -4520,
         "payee_name": "Woolworths",
         "imported_payee": "WOOLWORTHS 1234 SYDNEY",
         "category": "<live-category-uuid-from-schema>",
         "category_name": "Groceries",
         "notes": "",
         "cleared": true,
         "confidence": "high",
         "reason": "Supermarket"
       }
     ]
   }
   ```
   - Use `source_files` (optional array) when combining multiple inbox statements into one account batch so `commit-batch` archives all of them automatically.
   - For ambiguous items, set `"confidence": "needs_review"`, set `"category"` to your best guess (or `null`), and write a short `"reason"` explaining what needs clarification.
5. **Run the deterministic preview & Actual `--dry-run`**
   ```bash
   npm run preview-batch -- invoices/staged/<stem>.json
   # Optional: pass --all to print every transaction row for line-by-line auditing
   npm run preview-batch -- invoices/staged/<stem>.json --all
   ```
   - Fix any hard validation errors before presenting to the user.
6. **Present the review to the user**
   - Show the **Balance Reconciliation** (current → projected Actual balance, accounting for any paired inbound transfers, and match/discrepancy vs `statement_ending_balance_cents` if available).
   - Show the **Ambiguous / Needs Review** items first with specific questions.
   - Show a compact **Category Breakdown** and total.
   - Highlight any **Potential Duplicates** flagged by the script.
   - Ask for confirmation (or corrections) before committing.
7. **Commit on approval & persist rules in the right layer**
   - Apply any user corrections to `invoices/staged/<stem>.json`.
   - **Rule placement:**
     - For simple, deterministic 1-to-1 merchant → category rules (e.g. `Google One` → `Bills (Flexible)`), propose creating a **native Actual Budget rule** (`npm run actual -- rules create --data '...'`) so Actual stays the single source of truth and applies it even outside AI workflows.
     - Reserve `context/categorization.md` for nuanced, judgment-based guidance that Actual's rule engine cannot express (e.g. dollar thresholds, split conventions, or employer-funded pass-through benefits).
   - Re-run `npm run preview-batch -- invoices/staged/<stem>.json` if modified, then commit:
     ```bash
     npm run commit-batch -- invoices/staged/<stem>.json
     ```
   - This imports the batch into Actual, prints post-commit balance reconciliation, and archives the source invoice(s) and staged JSON into `invoices/processed/`.

---

## Workflow 2: Natural-Language Financial Queries

Prefer `npm run query` over fetching raw transaction dumps so calculations are done deterministically in code:

```bash
# Monthly spending by category
npm run query -- --start 2026-01-01 --end 2026-03-31 --group-by category

# Month-by-month trend for a category
npm run query -- --start 2026-01-01 --category Groceries --group-by month

# Search by merchant
npm run query -- --payee Amazon --limit 25

# Find uncategorized transactions
npm run query -- --uncategorized --limit 50

# JSON output for further analysis
npm run query -- --start 2026-01-01 --group-by category --format json
```

For ad-hoc Actual CLI commands (e.g. listing budgets, rules, or running custom AQL), use:
```bash
npm run actual -- <actual-cli-args>
```

---

## Workflow 3: Budget Month Cleanup & Allocation

When the user asks to audit, close, or allocate monthly budgets:

1. **Read-only audit first:** Inspect budget months (prefer a single `@actual-app/api` session when reading or updating many months/categories at once to avoid repeated login overhead).
2. **Don't rewrite old history unnecessarily:** Focus on closing the most recent completed month (covering overspent categories and any red rollover debt) rather than retroactively editing months from earlier in the year.
3. **Respect envelope types:** Keep positive rollovers on sinking funds and discretionary envelopes unless the user asks to sweep them; sweep fixed-bill leftovers or trapped balances cleanly into savings or `To Budget`.
4. **Live on Last Month's Income:** Use Actual's `hold-next-month` (`budgets hold-next-month`) to carry the prior month's salary cleanly into the next month's `To Budget` while closing the prior month at `To Budget = $0.00`.
5. **Preview before mutating:** Always present the exact dollar-for-dollar `set-amount` and `hold-next-month` changes (plus resulting `To Budget` and savings balances) and wait for explicit approval before writing.
