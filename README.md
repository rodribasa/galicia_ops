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

Stock and bond positions contain `ticker`, `name`, `group`, `quantity`, `price` and `marketValue`. The stock/bond layout follows the supplied response: desktop rows only, including hidden desktop rows; mobile and drawer copies are excluded. Names come from the description cell, quantities from the quantity cell, prices from the first price subcolumn and market values from the balance cell. Distinct rows remain distinct; positions are not merged by ticker or across accounts.

Quantities and monetary values remain strings in the source format (for example, `"1.234,5000"` and `"$ 1.234,50"`). No conversion to JavaScript numbers or inferred decimal precision occurs. Missing prices and market values are null.

FIMA reads desktop rows from `FondoFimaDesk…` tables. It maps Fondo, Cuotapartes, Precio and Saldo valorizado to `name`, `units`, `unitValue` and `marketValue`. Currency comes from the row class when there is no Moneda column, and `shareClass` is null when Clase is absent. Variación and mobile copies are not included. The previous provisional layout is still supported. Unrecognized layouts fail explicitly instead of printing raw HTML or inventing positions.

Empty portfolios have not been verified; missing desktop tables, missing rows and incomplete required fields produce errors. Successful extraction does not prove full portfolio coverage.

## Current limits

This implementation targets password flow posting to `/Users/Login`. The separate `/authentication/AuthenticationCredentials` flow for longer passwords is not implemented and is rejected before any request.

`DevicePrintAdaptive` remains as supplied in the form. The program does not fabricate browser information, execute bank JavaScript, solve challenges or bypass access controls. If browser telemetry, JavaScript-based SSO, CAPTCHA, MFA or another interactive step is mandatory, this HTTP flow may fail. A non-login redirect alone does not prove authentication; the protected endpoint responses must still pass HTTP and content-type checks.

The code is based on supplied HTML and JavaScript, not a verified bank API contract. Login, redirects and cross-subdomain access have not been tested against the real bank. No live connection was made during implementation. A live test requires specific authorization.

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
Fecha | Ticker | Nominales / Cuotapartes | Último precio | Saldo valorizado | Moneda | Grupo | Nombre | Clase | FX
```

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
Both calculated columns contain formulas; existing formulas are not changed.

Exports must run serially: the workflow's concurrency group does this for
workflow runs, but simultaneous local/manual writers can still race between
reading IDs and appending. A failed/uncertain append is not retried automatically;
rerun to read stored IDs again. No trades or credentials are printed in logs.
Tests use synthetic Sheets, DoltHub and bank responses; development does not
perform live bank requests or actual Sheets writes.

### Synthetic test suite

```sh
npm test
```

`tests/session.test.mjs` uses synthetic HTTP responses and a generated RSA key. It checks the encrypted message and padding, multi-block messages, credential forwarding, cookie domain scope, redirects, rejected requests and cleanup. `tests/holdings.test.mjs` checks synthetic HTML extraction, decimal string preservation, desktop selection, structured output and suppression of partial results. Tests do not connect to the bank.

The `transport` option to `login`, and `startSession` and `print` options to the runner, let tests replace network and terminal output. Normal execution supplies none of these.

Only the two holdings endpoints are allowed through `session.query`. Authentication state stays in memory. Keep terminal output local and do not commit or share raw bank responses, credentials or cookies. Never request or use a transaction password.
