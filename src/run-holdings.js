/**
 * Log in to Banco Galicia and read:
 * - Investment purchases and sales.
 * - FIMA fund positions.
 * - Stock and bond holdings.
 *
 * Run: node src/run-holdings.js
 * Equivalent command: npm run holdings:print
 * The command loads .env and reports progress to standard error.
 * It does not print portfolio data unless the caller supplies a print callback.
 * An import does not load .env or start requests.
 */

import { config } from 'dotenv';
import { pathToFileURL } from 'node:url';
import { login } from './login.js';
import { fetchFima } from './fetchFima.js';
import { fetchHoldings } from './fetchHoldings.js';
import { fetchMovements } from './fetchMovements.js';

/**
 * @typedef {object} HoldingsEnvironment
 * @property {string} GALICIA_DNI Login document number. Do not log this value.
 * @property {string} GALICIA_USUARIO Login user name.
 * @property {string} GALICIA_PASSWORD Login password. Never use the transaction password.
 * @property {string} GALICIA_INVESTMENT_ACCOUNT Account for the movements query.
 * @property {string} [GALICIA_MOVEMENTS_INIT_DATE] Start date in YYYY-MM-DD format.
 * @property {string} [GALICIA_MOVEMENTS_FINAL_DATE] End date in YYYY-MM-DD format.
 */

/**
 * @typedef {object} HoldingsResult
 * @property {import('./fetchMovements.js').InvestmentTrade[]} movements Parsed purchases and sales.
 * @property {import('./fetchFima.js').FimaPosition[]} fima Parsed fund positions.
 * @property {import('./fetchHoldings.js').SecurityPosition[]} holdings Parsed stock and bond positions.
 */

/**
 * Read movements first. Then read FIMA and securities holdings in parallel.
 *
 * Wait for both holdings requests before cleanup, even if one fails.
 * Return data only when all queries succeed. Do not publish partial results.
 * Always close the local bank session after login succeeds.
 * The optional print callback receives formatted JSON before cleanup finishes.
 *
 * @param {object} [options] Existing runtime options.
 * @param {HoldingsEnvironment} [options.env=process.env] Credentials, account, and optional dates.
 * @param {typeof login} [options.startSession=login] Function that opens the bank session.
 * @param {function(string): void} [options.print] JSON output callback. The default does nothing.
 * @param {function(string): void} [options.reportProgress] Progress callback. The default does nothing.
 * @returns {Promise<HoldingsResult>} Complete parsed results. Numeric source strings remain strings.
 * @throws {Error} If login, any query, an output callback, or cleanup fails.
 */

export async function runHoldings({
  env = process.env,
  startSession = login,
  print = () => {},
  reportProgress = () => {}
} = {}) {
  reportProgress('Signing in and opening Investments...');
  const session = await startSession(env.GALICIA_DNI, env.GALICIA_USUARIO, env.GALICIA_PASSWORD);
  try {
    reportProgress('Querying investment movements...');
    const movements = await fetchMovements(session, {
      investmentAccount:env.GALICIA_INVESTMENT_ACCOUNT,
      initDate:env.GALICIA_MOVEMENTS_INIT_DATE,
      finalDate:env.GALICIA_MOVEMENTS_FINAL_DATE
    });
    reportProgress('Querying CompletarDataFIMA and CompletarDataByA...');
    const [fima, holdings] = await Promise.allSettled([fetchFima(session), fetchHoldings(session)]);
    if (fima.status === 'rejected' || holdings.status === 'rejected') {
      const failures = [];
      if (fima.status === 'rejected') failures.push(`FIMA: ${fima.reason.message}`);
      if (holdings.status === 'rejected') failures.push(
        `Stocks and bonds: ${holdings.reason.message}`
      );
      throw new Error(failures.join('\n'));
    }
    const result = {movements, fima:fima.value, holdings:holdings.value};
    print(JSON.stringify(result, null, 2));
    return result;
  } finally {
    await session.close();
  }
}

// Run only when Node executes this file directly. Imports do not query the bank.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    config({quiet:true});
    await runHoldings({reportProgress:console.error});
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
