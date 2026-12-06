# Actual Budget AI Accountant

A lightweight, model-agnostic workspace for using an AI coding agent to process bank statements into [Actual Budget](https://actualbudget.org/) (hosted on PikaPods or self-hosted) and answer natural-language questions about your spending.

Everything runs through local npm dependencies (`@actual-app/cli` inside `./node_modules`) and plain Markdown instructions, so you can use it with Antigravity, Claude Code, Cursor, Codex, or a local LLM without rewriting your setup.

---

## How It Works

```mermaid
flowchart LR
    A["Drop invoice in<br/>invoices/inbox/"] --> B["AI syncs live schema<br/>& stages JSON batch"]
    B --> C["preview-batch<br/>validate + dedup + --dry-run"]
    C --> D["Human reviews &<br/>clarifies ambiguous rows"]
    D --> E["commit-batch<br/>import & archive to processed/"]
```

### Example Preview Output

Before anything touches your Actual server, `npm run preview-batch` validates the AI's staged JSON and runs Actual's `--dry-run`:

```text
=== Batch Preview: invoices/staged/nov-statement.json ===
Account:     Everyday Checking (a1b2c3d4-...)
Source file: invoices/inbox/nov-statement.pdf
Rows:        18
Date range:  2026-11-01 to 2026-11-30
Total:       -$1,428.50

Category Breakdown:
  - Food / Groceries: 7 tx, -$612.40
  - Living / Utilities: 2 tx, -$245.00
  - Shopping / General: 5 tx, -$386.10
  - Uncategorized: 1 tx, -$185.00

NEEDS REVIEW (1):
  - Row 12 | 2026-11-19 | -$185.00 | PAYPAL *ACME -> Uncategorized (Ambiguous merchant)

POTENTIAL DUPLICATES: 0
```

You clarify the flagged row(s), and only after you confirm does `npm run commit-batch` write to Actual and move both the statement and staged batch into `invoices/processed/`.

---

## Why It's Built This Way

- **Actual Budget is the single source of truth.** Category and account UUIDs are never hardcoded in Markdown. `npm run sync-schema` pulls your live schema into `.cache/schema.json` on demand, so renaming or adding categories in Actual requires zero maintenance here.
- **Deterministic scripts handle what LLMs are bad at.** LLMs are great at interpreting messy merchant names and natural-language questions, but error-prone at arithmetic, UUIDs, and repetitive CLI calls. Scripts handle integer-cent validation, total-sum checks, duplicate detection, Actual `--dry-run`, archiving, and query aggregations—keeping token usage low and making the workflow reliable even with smaller or local models.
- **Human-in-the-loop by default.** The AI never runs live writes directly. Every import goes through a single reviewable JSON file (`invoices/staged/`), explicit `needs_review` flags for uncertain rows, and Actual's native `--dry-run`.
- **Vendor- and model-agnostic.** Core rules and workflows live in plain Markdown ([AGENTS.md](AGENTS.md)), not in a tool-specific config format.
- **Private by default.** `.env`, personal categorization notes (`context/*.md`), bank invoices (`invoices/`), and local sync caches (`.cache/`, `actual-data/`) are all gitignored so personal financial data doesn't get committed by accident.

---

## Project Layout

```text
.
├── .env.example                 # Template for PikaPods / Actual credentials
├── AGENTS.md                    # Instructions & safety guardrails for any AI agent
├── context/
│   ├── categorization.example.md # Template for personal categorization hints
│   └── accounts.example.md       # Template for optional account mapping notes
├── invoices/
│   ├── inbox/                   # (gitignored) Drop new statements (PDF, CSV, etc.) here
│   ├── staged/                  # (gitignored) Reviewable JSON batches before import
│   └── processed/               # (gitignored) Archived statements after commit
└── scripts/
    ├── setup.mjs                # Copies *.example files into local gitignored copies
    ├── actual.mjs               # Loads .env and runs local @actual-app/cli
    ├── sync-schema.mjs          # Pulls live accounts, categories, and transfer payees
    ├── parse-ofx.mjs            # Zero-dependency parser for OFX 1.x (SGML) & 2.x (XML)
    ├── preview-batch.mjs        # Validates batch + balance reconciliation + dedup + --dry-run
    ├── commit-batch.mjs         # Imports approved batch, reconciles balance & archives files
    └── query.mjs                # Aggregated query helper for natural-language Q&A
```

---

## Quick Start

Requires **Node.js 22+**.

1. **Install dependencies locally and scaffold local config files:**
   ```bash
   npm install
   npm run setup
   ```

2. **Add your Actual Budget / PikaPods details to `.env`:**
   - `ACTUAL_SERVER_URL` — Your PikaPods or self-hosted Actual URL
   - `ACTUAL_PASSWORD` — Your Actual server password
   - `ACTUAL_SYNC_ID` — Found in Actual under **Settings → Show advanced settings → Sync ID**
   - `ACTUAL_ENCRYPTION_PASSWORD` — Only if end-to-end encryption is enabled

3. **Test the connection and sync your live schema:**
   ```bash
   npm run sync-schema
   ```

4. **Import a bank statement:**
   - Drop a PDF/CSV statement into `invoices/inbox/`.
   - Ask your AI assistant: *"Process the new invoice in `invoices/inbox/`."*
   - Review the preview, clarify any flagged items, and confirm to commit.

5. **Ask questions about your finances:**
   - Ask your AI assistant in plain English (e.g., *"How much did I spend on groceries by month this year?"*), or run `npm run query -- --help` directly.
