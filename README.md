# Galicia holdings

A small read-only HTTP program: log in once, query FIMA and stock/bond holdings, and extract positions and print one structured JSON result to the local terminal. No browser is opened.

## Setup

Use Node.js 20.18.1 or later.

```sh
npm install
```

Fill in the project root `.env` file:

```dotenv
GALICIA_DNI=""
GALICIA_USUARIO=""
GALICIA_PASSWORD=""
```

To query and print positions locally without writing to Google Sheets, run:

```sh
npm run holdings:print
```

`dotenv` loads `.env` automatically. Existing terminal environment variables take precedence. `.env` is ignored by Git; `.env.example` contains the required empty fields.

## Flow

1. `src/run-holdings.js` reads the credentials and calls `login(dni, username, password)`.
2. `src/login.js` downloads `/login`, keeping cookies in memory. It extracts the verification token and the RSA public key and prefix from that fresh response.
3. `src/encrypt-credentials.js` builds the message from the supplied bank JavaScript and encrypts it using Node's RSA PKCS#1 v1.5 implementation. Ciphertext blocks are hexadecimal, separated by spaces. The original username and password form fields are replaced with zeros, matching the page's behavior.
4. Login submits the form to `/Users/Login` and follows HTTP redirects on the two expected bank origins. It rejects login forms and recognizable challenge redirects.
5. When login ends in Online Banking, it follows `/navigation/menulink/6` to the SSO form at `/navigation/showexternal/80`. It reads the freshly issued `tokenML`, posts it to the known investment `/Navigation/SSOEntryPoint`, and follows HTTP redirects through `/Navigation/MenuLink/80` to `/inversiones/inicio`, keeping the same cookie jar. The form must target that exact SSO endpoint with method POST; missing or unexpected forms stop the flow. Page scripts are never executed.
6. `src/fetchFima.js` and `src/fetchHoldings.js` query the two holdings endpoints and extract desktop position rows. They share the JSON and HTML loader and return positions without printing.
7. The runner attempts both queries after login and waits for both to finish before clearing in-memory cookies. It prints and returns `{fima, holdings}` only if both extractions succeed. Progress and errors go to standard error; login HTML and raw endpoint bodies are not printed.

`functions.js` is the source reference supplied by the user. The application does not execute or import that browser bundle. Its RSA behavior is implemented using `node:crypto`; its browser fingerprint functions are not reproduced.

## Extracted positions

Stock and bond positions contain `ticker`, `name`, `group`, `quantity`, `price`, `ppc`, `rendimiento` and `marketValue`. The stock/bond layout follows the supplied response: desktop rows only, including hidden desktop rows; mobile and drawer copies are excluded. Names come from the description cell, quantities from the quantity cell, prices from the first price subcolumn and market values from the balance cell. Distinct rows remain distinct; positions are not merged by ticker or across accounts.

Quantities and monetary values remain strings in the source format (for example, `"1.234,5000"` and `"$ 1.234,50"`). No conversion to JavaScript numbers or inferred decimal precision occurs. Missing prices and market values are null.

FIMA reads desktop rows from `FondoFimaDesk…` tables. It maps Fondo, Cuotapartes, Precio and Saldo valorizado to `name`, `units`, `unitValue` and `marketValue`. Currency comes from the row class when there is no Moneda column, and `shareClass` is null when Clase is absent. Variación and mobile copies are not included. The previous provisional layout is still supported. Unrecognized layouts fail explicitly instead of printing raw HTML or inventing positions.

Empty portfolios have not been verified; missing desktop tables, missing rows and incomplete required fields produce errors. Successful extraction does not prove full portfolio coverage.

## Current limits

This implementation targets password flow posting to `/Users/Login`. The separate `/authentication/AuthenticationCredentials` flow for longer passwords is not implemented and is rejected before any request.

`DevicePrintAdaptive` remains as supplied in the form. The program does not fabricate browser information, execute bank JavaScript, solve challenges or bypass access controls. If browser telemetry, JavaScript-based SSO, CAPTCHA, MFA or another interactive step is mandatory, this HTTP flow may fail. A non-login redirect alone does not prove authentication; the protected endpoint responses must still pass HTTP and content-type checks.

The code is based on supplied HTML and JavaScript, not a verified bank API contract. Login, redirects and cross-subdomain access have not been tested against the real bank. No live connection was made during implementation. A live test requires specific authorization.

## Local Google Tasks authorization

This separate command authorizes Google Tasks only. It does not access Galicia,
list/create/update tasks, modify workflows, or configure GitHub Secrets.
It requires macOS, Node.js and Apple's Swift command-line tools (the native
helper uses Security.framework to write to Keychain without placing a token
in a process argument).

Pass the existing downloaded **desktop** OAuth client JSON as the only argument:

```sh
npm run tasks:auth -- "/Users/user/Downloads/google-tasks-desktop.json"
```

Replace that example path with your file's actual location outside this
repository. The command reads it at runtime and never copies it into the
project or displays its contents. Symlinks resolving inside the repository
are rejected too. No `.env` variables or service-account credentials are used.

The command binds an ephemeral port exclusively on `127.0.0.1` and opens the
system browser on Google's official consent page. It requests only
`https://www.googleapis.com/auth/tasks`, offline access and explicit consent,
with fresh PKCE S256 and a random verified state. The callback expires after
five minutes; Ctrl+C cancels it. The listener closes on success and failure.
Only the fixed Google OAuth token endpoint receives the authorization code,
verifier and client credentials. No Google Tasks API request is made.

If Google returns a refresh token, a native helper receives it through stdin
and stores it as a generic password in the macOS Keychain, with service
`galicia-ops.google-tasks.oauth.testing` and account equal to the OAuth client ID.
The same client uses one local credential slot; a newly returned refresh token
updates that slot. The token is not printed, placed on the clipboard, passed
in process arguments or environment variables, or saved to a token file.
The helper's output is suppressed; the terminal confirms only whether a refresh
token was saved. If Google returns no refresh token, the helper is not called
and any existing Keychain credential is left untouched. A Keychain write can
require a native macOS permission/unlock prompt.

For an external OAuth app in **Testing** mode, the refresh token expires after
**seven days** with this Tasks scope. This is separate from the shorter access
token lifetime. See [Google's refresh-token expiration documentation](https://developers.google.com/identity/protocols/oauth2#expiration)
and [desktop OAuth/PKCE documentation](https://developers.google.com/identity/protocols/oauth2/native-app).
The definitive authorization for GitHub Actions will be performed separately
before enabling a future Tasks workflow. Do not reuse or publish this testing
credential as a GitHub Secret at this stage.

Development tests use fictitious external client files, a local callback, and
mocked browser, Google token responses and Keychain writes. They never open a
real consent screen or write a real Keychain credential. No authorization was
started during implementation.

## Manual Google Tasks OAuth check (prepared only)

`.github/workflows/tasks-oauth-check.yml` is a separate, manual-only
`workflow_dispatch` check. There is no schedule, push or PR trigger. It uses
Node.js 22, `npm ci`, and only `contents: read` repository permission; no OIDC,
Swift, Keychain or bank integration is involved. Existing workflows and the
local `tasks:auth` command are unchanged.

The standalone command is:

```sh
npm run tasks:check
```

It reads the following environment values directly, without loading `.env`:

| Future GitHub configuration | Name | Purpose |
| --- | --- | --- |
| Repository Secret | `GOOGLE_TASKS_CLIENT_ID` | OAuth client ID |
| Repository Secret | `GOOGLE_TASKS_CLIENT_SECRET` | Matching OAuth client secret |
| Repository Secret | `GOOGLE_TASKS_REFRESH_TOKEN` | Refresh token for that client/user |
| Repository variable | `GOOGLE_TASKS_LIST_NAME` | Exact target title: `Vencimientos Galicia` |

The workflow passes these values only to the check step, not dependency
installation. No configuration or Secrets were created during implementation.
Review the workflow and Google's OAuth publishing configuration first; the
definitive authorization will be performed separately afterward. The existing
Testing-mode refresh token still has the documented seven-day expiration.
Do not execute the check with real credentials until that review is complete.

`tasks:check` exchanges the refresh token at Google's official OAuth token
endpoint for an access token used only in memory. Its only Tasks API method is
[`tasklists.list`](https://developers.google.com/workspace/tasks/reference/rest/v1/tasklists/list).
It follows every `nextPageToken`, requesting only list titles and the next-page
token, then requires exactly one title equal to `GOOGLE_TASKS_LIST_NAME`.
It does not fall back to the default list, read task contents, print list titles
or IDs, or save tokens. Success prints only that authentication succeeded and
exactly one target list was found.

Failures use sanitized categories: `CONFIGURATION_MISSING`,
`CREDENTIAL_REJECTED`, `API_ERROR`, `LIST_NOT_FOUND`, or `LIST_AMBIGUOUS`.
No credentials, authorization headers or response bodies are logged. This
check verifies authentication and list discovery only; **it does not verify
write access** and never creates, edits or deletes tasks.

`tests/tasks-check.test.mjs` uses synthetic environment values and mocked HTTP
responses for success, pagination, ambiguous/missing targets, missing variables,
rejected credentials and API errors. It can be run offline with
`node --test tests/tasks-check.test.mjs`. No real login, credential refresh,
remote workflow execution, Tasks write or bank request was performed.

## Tests

### Recent trades

`src/fetchMovements.js` queries `GET /bff/movements` using the `Skywalker`
cookie from the authenticated session as a bearer token. The token stays in
memory and is never printed; `GALICIA_ACCESS_TOKEN` is no longer required.
If the HTTP login does not receive this cookie, the query fails explicitly.
Token refresh is not implemented and live authentication remains unverified.

`run-holdings.js` first queries and parses movements, then queries FIMA and
securities holdings concurrently using the same login session. It returns
`{movements, fima, holdings}` only when all queries succeed. Portfolio data is
not printed by default; an explicit `print` callback can receive formatted JSON. Set
`GALICIA_INVESTMENT_ACCOUNT`, `GALICIA_MOVEMENTS_INIT_DATE` and
`GALICIA_MOVEMENTS_FINAL_DATE` (YYYY-MM-DD). Both dates are optional: omitted
or empty values default independently to today minus 7 days for the start and
today for the end, using the Buenos Aires calendar date. Explicit dates are
preserved. Run `node src/run-holdings.js`.
Errors produce a failing exit code; the session closes after all started queries
settle. The Sheets exporter uses this runner for positions and, when configured, trades.

`parseMovements` also accepts an already decoded response without a network request.
It extracts purchases and sales only, using the instrument code as the ticker and
the trade date rather than the settlement date. It keeps the operation ID for future
deduplication without assuming that all instruments are stocks or bonds.

### Export to a private Google Sheet

Run `npm run export:sheets -- --dry-run` to preview rows from a local `holdings.local.json`. It does not read credentials, contact Galicia, or write to Google Sheets. The local file is required; there is no built-in sample.
The `--fixture` flag also enables this preview. The Git-ignored file contains parsed `{fima, holdings}` only, not raw HTTP responses or credentials.

Previews use a synthetic FX rate unless you add `--live-fx`. Live exports use `1` for USD and the MEP midpoint in ARS per USD for ARS positions. The midpoint is the average of bid and ask from the latest complete `USDM_ARS` quote in DoltHub's `fx_rate` table on or before the snapshot date. If no valid quote is available, the holdings export stops.

For a live export, use the dedicated `Historial` tab (or set `GOOGLE_SHEETS_TAB`) with these headers in row 1:

```text
Fecha | Ticker | Nominales / Cuotapartes | Último precio | Saldo valorizado | Moneda | Grupo | Nombre | Clase | FX | PPC | Rendimiento Galicia
```

For existing tabs, set K1 to PPC and L1 to Rendimiento Galicia. The export reads the third price subcolumn as PPC and the percentage inside the next cell as the bank-reported return. Galicia includes income payments, principal repayments and dividends in this return. It keeps the percentage as displayed without adding dividends separately or using daily variation. Missing values and FIMA rows leave these columns blank.

Enable the Sheets API in a Google Cloud project and share only the target spreadsheet with a dedicated service account as Editor. Keep general access Restricted. Set `GOOGLE_SHEETS_ID` to the ID from the Sheet URL and supply a short-lived `GOOGLE_SHEETS_ACCESS_TOKEN` for that service account with the Sheets write scope (`https://www.googleapis.com/auth/spreadsheets`). Run `npm start` (equivalent to `npm run export:sheets`). It appends one row per returned position using the Buenos Aires date and preserves decimal strings. If that date is already in the tab, it skips the holdings write. It skips bank login too when trades export is disabled.

The GitHub Actions export workflow is scheduled daily at 22:20 UTC (19:20 Buenos Aires time) once the workflow is on the repository's default branch. It can also run manually through `workflow_dispatch`. It installs dependencies and runs the export directly, without running tests. Manual runs accept optional `init_date` and `final_date` inputs in YYYY-MM-DD format for movements. Blank inputs and scheduled runs use today minus 7 days through today in Buenos Aires. These inputs do not change the snapshot date. With trades export enabled, new movements are still processed when the holdings snapshot already exists. Configure these repository secrets under Settings → Secrets and variables → Actions:

- `GALICIA_DNI`
- `GALICIA_USUARIO`
- `GALICIA_PASSWORD` (the login password, never the transaction password)
- `GALICIA_INVESTMENT_ACCOUNT` (investment account used by the movements query)
- `GOOGLE_SHEETS_ID`

Optionally set the repository variable `GOOGLE_SHEETS_TAB`; the default is `Historial`. No GitHub environment is required. The workflow uses GitHub OIDC through `google-github-actions/auth@v3` to obtain a fresh access token for each execution, with the Sheets write scope. Do not store `GOOGLE_SHEETS_ACCESS_TOKEN` in GitHub Secrets; the export step receives the action's `access_token` output directly.

The configured Workload Identity provider is `projects/679978111075/locations/global/workloadIdentityPools/github-galicia/providers/github` and the service account is `galicia-sheets@galiciaops.iam.gserviceaccount.com`. Configure provider trust and service account impersonation for the intended GitHub repository and branch. Enable the Sheets API and share the target spreadsheet with this service account as Editor.

### Append new trades

`src/googleSheets/tradesSheets.js` appends parsed movements to the existing
`trades` tab, with these exact headers in B3:L3:

```text
year | DCA month | day | ticker | portfolio | FX | price | quantity | comisions | pxq | trade_id
```

Set `GOOGLE_TRADES_SHEETS_ID` to the destination spreadsheet ID (separate from
the holdings history spreadsheet), locally or as a repository secret. Share
that spreadsheet with the existing export service account as Editor; no new
credentials are needed. The workflow forwards this optional secret. With it
set, `npm run export:sheets` loads the bank session once, appends new trades,
and appends the holdings snapshot only if today's snapshot is missing. With
it unset, only holdings are exported. The existing `--dry-run` previews holdings
only and never writes trades.

The module reads the existing rows before writing. `operationId` is saved as
text in `trade_id`, including leading zeros. Existing IDs and repeated input
IDs are skipped; conflicting copies of an incoming ID fail the batch. Manual
rows without IDs are matched by year/month/day, ticker, signed quantity and
currency (inferred from FX=1 for USD). Prices are intentionally excluded from
this legacy match because the manual rows can contain different prices.
Matching manual rows are left unchanged and skipped; ambiguous matches fail
before any write. These legacy matches are conservative heuristics, not proof
of identity. Populate accurate IDs manually to distinguish otherwise identical
trades. No existing rows are overwritten or backfilled.

ARS trades use the exact trade date's official `USD_ARS` midpoint from DoltHub
`rbasa/macroeconomia`, table `fx_rate`: `(bid + ask) / 2`. Both sides must be
present and positive. A missing date stops the batch; there is no fallback to
another date. Quotes are loaded once per date and only for new trades. USD
trades use FX=1. DD/MM/YYYY bank dates are converted to calendar components;
sales use negative quantities. Values exceeding Sheets numeric precision are
rejected rather than silently truncated. Source decimal strings remain intact
in the movements query result.

`portfolio` uses the existing `asset_portfolio!B4:C` lookup, with `PENDING` for
unmapped tickers. Estimated commissions follow the recent Argentine equity
rows: `price * ABS(quantity) * (0.0045 + 0.0007) * 1.21 / FX`, or 0.6292% of
notional in USD. This is the same estimate applied to imported trades, not
actual fees reported by the bank or a verified fee schedule for every
instrument. New `pxq` formulas use `price / FX * quantity + commission`, avoiding
the old rows' second FX division of a commission already expressed in USD.
Commissions are calculated by the program and written as numeric USD values
without rounding to display precision. `pxq` remains a Sheet formula; existing
rows and formulas are not changed.

Exports must run serially: the workflow's concurrency group does this for
workflow runs, but simultaneous local/manual writers can still race between
reading IDs and appending. A failed/uncertain append is not retried automatically;
rerun to read stored IDs again. No trades or credentials are printed in logs.
Tests use synthetic Sheets, DoltHub and bank responses; development does not
perform live bank requests or actual Sheets writes.

### Credit card settlement dates

`src/fetchCreditCards.js` starts the read-only cards module. Call
`fetchCreditCards(session)` with the in-memory session returned by `login`.
It queries only the observed `GET /bff/overview/cards` endpoint with the
Skywalker bearer token and the cards origin. The existing login still opens
Investments; its token's compatibility with the cards endpoint has not been
tested live. A missing token, failed HTTP response or unsupported response
stops the query without exposing bank response bodies.

`parseCreditCards(payload)` can parse a decoded overview without making a
request. Each result contains `brand`, `lastFour`, `closingDates`,
`statementDueDates` and `totalPayment`. Both date objects preserve the source's `previous`,
`current` and `next` keys as ISO strings; absent dates remain null. `next`
matches the next closing/due dates observed on the cards screen. Keep
`current` and `previous` distinct; no cycle identifier is inferred from them.
Last four digits are display references, not guaranteed unique card IDs.

The module excludes full card/account numbers, owner names and all unselected
fields. `totalPayment.ARS` and `.USD` come only from the overview's
`settlement_total_payment` currency/amount entries. Decimal strings are preserved;
numeric inputs are returned as strings, and missing amounts remain null.
Minimum payments and accumulated consumption are not substituted. The totals'
association with a particular cycle is not confirmed: do not assume they are
the final amounts for the upcoming due date. No cycle identifier is inferred.

Run the local card-task synchronization with the existing Galicia credentials
and the Google Tasks environment variables described above:

```sh
node src/run-cards.js
# Equivalent: npm run cards:sync
```

This command now **writes to Google Tasks**. The old `cards:print` npm script
was replaced with `cards:sync` to make that behavior explicit. It logs in once,
queries `fetchCreditCards(session)`, closes the bank session in `finally`, and
passes only parsed card data to `src/googleTasks/cardTasks.js`. Card details and
amounts are no longer printed. Only progress and created/updated/unchanged
counts are reported. The separate `cards-tasks-sync.yml` workflow runs it every
Sunday at 23:00 in Buenos Aires (Monday 02:00 UTC, cron `0 2 * * 1`). It also
supports manual `workflow_dispatch` and has no push/PR trigger. Scheduled runs
use the workflow on the repository's default branch, so commit and push this
configuration there before expecting automatic execution.
The shared login still performs its existing Investments SSO handoff; this
runner does not query holdings or investment movements.

`syncCardTasks(cards, {env})` uses `GOOGLE_TASKS_CLIENT_ID`,
`GOOGLE_TASKS_CLIENT_SECRET`, `GOOGLE_TASKS_REFRESH_TOKEN` and
`GOOGLE_TASKS_LIST_NAME` (set to `Vencimientos Galicia`). It shares OAuth and
exact list discovery with the read-only `tasks:check` command, which still
only calls `tasklists.list` and performs no writes. It does not launch consent
or read the local Keychain automatically. No credentials were configured or
real authorization performed during implementation.

For manual execution on GitHub Actions, use **Actions > Credit card reminders >
Run workflow** after reviewing the OAuth publishing configuration and providing
the definitive credentials. The workflow uses the three existing `GALICIA_*`
login secrets, the three `GOOGLE_TASKS_*` OAuth secrets, and the repository
variable `GOOGLE_TASKS_LIST_NAME`. Credentials are available only to the sync
step. It uses Node.js and npm, without OIDC, Swift or Keychain. A concurrency
group prevents overlapping executions of this workflow. The read-only
`tasks-oauth-check.yml` and the holdings workflow remain unchanged. No remote
execution or real task write was performed during this change.

For each Visa/Mastercard, synchronization manages these pending task titles:

- `Vencimiento GGAL TC Visa` / `Vencimiento GGAL TC Mastercard`, dated with
  `statementDueDates.next`, with `Monto en ARS` and `Monto en USD` notes from
  `settlement_total_payment`. Missing amounts stay `No informado`, not zero.
- `Cierra TC GGAL Visa` / `Cierra TC GGAL Mastercard`, dated with
  `closingDates.next`.

Dates are sent as RFC3339 midnight UTC strings; Google Tasks stores their date
component only, without a time-of-day reminder. Overview totals are displayed
as reported; association of these totals with the upcoming settlement cycle
remains unconfirmed and no future payment amount is estimated.

Synchronization reads every page of pending tasks only (`showCompleted=false`,
`showHidden=false`, `showDeleted=false`). It matches solely by task title,
ignoring capitalization and surrounding whitespace. Existing dates, card
references, managed notes and cycle keys are not matching criteria. When one
pending task has the target name, its date and amounts are updated in place;
when none exists, a new pending task is created. Unchanged tasks are not
patched. Completed tasks are neither matched nor modified: a completed task
with that title does not prevent creating a new pending one. A new cycle
updates the same pending pair if they are still pending.

A managed notes block holds the generated details; notes outside that block
are preserved. Older cycle-based notes blocks are replaced on the matched
pending task rather than used as identifiers. For unmarked matching tasks,
old `Monto en ARS`/`Monto en USD` lines are replaced and unrelated notes kept.
The canonical title is restored when its capitalization differs.

More than one pending match for the same name stops the batch before writes,
as do multiple cards of the same brand (their requested task names would
collide), unsupported brands or missing next closing/due dates. The complete
batch is planned before writing, but Google Tasks writes are not transactional.
Run this command serially; simultaneous writers can race between reading and
insertion. Writes are not retried automatically. After a partial failure, rerun
to reread pending names and finish remaining updates. No real bank or Tasks
writes were performed in development; tests use invented responses only.

### Synthetic test suite

```sh
npm test
```

`tests/session.test.mjs` uses synthetic HTTP responses and a generated RSA key. It checks the encrypted message and padding, multi-block messages, credential forwarding, cookie domain scope, redirects, rejected requests and cleanup. `tests/holdings.test.mjs` checks synthetic HTML extraction, decimal string preservation, desktop selection, structured output and suppression of partial results. Tests do not connect to the bank.

The `transport` option to `login`, and `startSession` and `print` options to the runner, let tests replace network and terminal output. Normal execution supplies none of these.

Only the two holdings endpoints are allowed through `session.query`. Authentication state stays in memory. Keep terminal output local and do not commit or share raw bank responses, credentials or cookies. Never request or use a transaction password.

### Loan reminder

Run `npm run loan:sync` to read the active loan's next installment date
and synchronize `Vencimiento Prestamo <group>` in the configured Tasks list.
The bank response supplies the loan type at runtime.
This command writes to Google Tasks. It uses the same `GALICIA_*` secrets,
`GOOGLE_TASKS_CLIENT_ID`, `GOOGLE_TASKS_CLIENT_SECRET`,
`GOOGLE_TASKS_REFRESH_TOKEN`, and `GOOGLE_TASKS_LIST_NAME` configuration as cards.
No additional secret is required.

`fetchLoan.js` queries the observed HTTPS `/bff/loans/actives` endpoint.
The loan runner skips Investments SSO and uses Online Banking session cookies.
It requires exactly one active loan, reads its `group` for the title, and reads
`nextInstallment.dueDate` as DD/MM/YYYY. Missing, invalid, or multiple loans
stop the run before Tasks writes. Managed task notes include the installment number,
reported formatted installment amount, installment amount with its unit, TNA (%),
formatted outstanding balance, and numeric outstanding balance. Missing fields show
`No informado`; no amounts are inferred or converted. Loan/account identifiers
are excluded. The query function prints no response data. The implementation uses
the existing Skywalker token and does not copy browser/WAF cookies or fabricate
browser headers.

The reminder matches pending titles without letter case or surrounding spaces.
An existing pending reminder gets its date and managed notes updated. Otherwise,
a new pending reminder is created. Completed tasks remain unchanged. Multiple
pending matches stop the run before any write. Personal notes outside the
`[Galicia Ops]` block remain unchanged. Card and loan reminders share this
implementation in `src/googleTasks/taskSync.js`. Writes are not transactional;
do not run simultaneous local and workflow writers for the same reminder.

`.github/workflows/loan-tasks-sync.yml` checks the local calendar date
daily at 02:15 UTC (23:15 on the previous Buenos Aires calendar day).
Only the last calendar day of the month runs the bank/Tasks step, including
weekends and holidays. `src/helpers/last-month-day.js` handles months with 28, 29, 30,
or 31 days. The check makes no external requests and receives no credentials.
GitHub scheduled jobs can be delayed and do not guarantee an exact execution time.

Manual `workflow_dispatch` runs bypass the calendar gate and synchronize the
reminder immediately. Scheduled execution requires the workflow on the default
branch. The workflow uses `contents: read`, Node.js 22, and `npm ci`; credentials
are passed only to the synchronization step. Existing workflows are unchanged.
Review the Google OAuth publishing configuration and definitive credentials
before enabling the workflow. No live bank/Tasks check or remote workflow run
was performed during implementation; automated tests use synthetic responses.
