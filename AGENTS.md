# Agent instructions

## Scope
A read-only local program that logs in to Banco Galicia, queries FIMA and stock/bond holdings, extracts positions and prints structured JSON to the user's local terminal. Keep query functions free of console output. Preserve decimal strings and extract desktop rows without running page scripts. Do not add ETL, spreadsheet writes or scheduling unless requested.

## Safety boundaries
- Use synthetic responses for tests. Do not connect to the bank during development; live tests require specific authorization.
- Keep keys, credentials, cookies, account numbers and raw bank responses out of the model, Notion and repository. The user explicitly permits raw response output in their local terminal.
- Keep authentication state in memory. Never request or use the transaction password.
- Query only the two authorized holdings endpoints. Never trade, transfer, change bank data, query transactions or bypass CAPTCHA, MFA or access restrictions.
- HTTP login, redirects and request contracts remain unverified. The application supports the four-digit /Users/Login flow only; it does not fabricate browser fingerprints. Do not claim complete portfolio coverage from raw responses.

## Repository conventions
Use English for documentation, comments, functions and variables, preserving bank URLs, selectors, labels and existing credential environment names. Keep application code in `src/` and tests in `tests/`. Run `npm test` after changes. Avoid unnecessary abstractions and dependencies.
