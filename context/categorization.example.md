# Categorization Preferences & Rules

This file holds high-level personal preferences that an AI cannot easily guess from your live Actual Budget schema alone.

> **Do not** manually maintain your full list of Actual categories here—Actual Budget is the single source of truth, and `npm run sync-schema` fetches your live categories and IDs automatically.

## General Preferences

- Flag any transaction you are not confident about as `needs_review` instead of guessing.
- Never invent new categories—only use live categories from Actual Budget.
- Preserve useful merchant details in `notes` when normalizing a messy bank description into a clean `payee_name`.

## Merchant & Edge-Case Hints

<!-- Add one-liners here whenever you correct the AI and want it remembered for next time. Examples: -->
<!-- - "Costco" -> Groceries unless explicitly noted otherwise. -->
<!-- - "Amazon" charges over $100 -> mark as `needs_review` so I can confirm the category. -->
<!-- - Transfers to account ending 1234 -> treat as transfer, not an expense. -->
