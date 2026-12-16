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

### Export to a private Google Sheet

Run `npm run export:sheets -- --dry-run` to preview rows from a local `holdings.local.json`. It does not read credentials, contact Galicia, or write to Google Sheets. The local file is required; there is no built-in sample.
The `--fixture` flag also enables this preview. The Git-ignored file contains parsed `{fima, holdings}` only, not raw HTTP responses or credentials.

Previews use a synthetic FX rate unless you add `--live-fx`. Live exports use `1` for USD and the MEP midpoint in ARS per USD for ARS positions. The midpoint is the average of bid and ask from the latest complete `USDM_ARS` quote in DoltHub's `fx_rate` table on or before the snapshot date. If no complete quote is available, the export stops before logging in to Galicia.

For a live export, use the dedicated `Historial` tab (or set `GOOGLE_SHEETS_TAB`) with these headers in row 1:

```text
Fecha | Ticker | Nominales / Cuotapartes | Último precio | Saldo valorizado | Moneda | Grupo | Nombre | Clase | FX
```

Enable the Sheets API in a Google Cloud project and share only the target spreadsheet with a dedicated service account as Editor. Keep general access Restricted. Set `GOOGLE_SHEETS_ID` to the ID from the Sheet URL and supply a short-lived `GOOGLE_SHEETS_ACCESS_TOKEN` for that service account with the Sheets write scope (`https://www.googleapis.com/auth/spreadsheets`). Run `npm start` (equivalent to `npm run export:sheets`). It appends one row per returned position using the Buenos Aires date and preserves decimal strings. If that date is already in the tab, it skips the bank login and export.

The GitHub Actions export workflow is scheduled daily at 22:20 UTC (19:20 Buenos Aires time) once the workflow is on the repository's default branch. It can also run manually through `workflow_dispatch`. It installs dependencies and runs the export directly, without running tests. Configure these repository secrets under Settings → Secrets and variables → Actions:

- `GALICIA_DNI`
- `GALICIA_USUARIO`
- `GALICIA_PASSWORD` (the login password, never the transaction password)
- `GOOGLE_SHEETS_ID`

Optionally set the repository variable `GOOGLE_SHEETS_TAB`; the default is `Historial`. No GitHub environment is required. The workflow uses GitHub OIDC through `google-github-actions/auth@v3` to obtain a fresh access token for each execution, with the Sheets write scope. Do not store `GOOGLE_SHEETS_ACCESS_TOKEN` in GitHub Secrets; the export step receives the action's `access_token` output directly.

The configured Workload Identity provider is `projects/679978111075/locations/global/workloadIdentityPools/github-galicia/providers/github` and the service account is `galicia-sheets@galiciaops.iam.gserviceaccount.com`. Configure provider trust and service account impersonation for the intended GitHub repository and branch. Enable the Sheets API and share the target spreadsheet with this service account as Editor.

### Synthetic test suite

```sh
npm test
```

`tests/session.test.mjs` uses synthetic HTTP responses and a generated RSA key. It checks the encrypted message and padding, multi-block messages, credential forwarding, cookie domain scope, redirects, rejected requests and cleanup. `tests/holdings.test.mjs` checks synthetic HTML extraction, decimal string preservation, desktop selection, structured output and suppression of partial results. Tests do not connect to the bank.

The `transport` option to `login`, and `startSession` and `print` options to the runner, let tests replace network and terminal output. Normal execution supplies none of these.

Only the two holdings endpoints are allowed through `session.query`. Authentication state stays in memory. Keep terminal output local and do not commit or share raw bank responses, credentials or cookies. Never request or use a transaction password.
