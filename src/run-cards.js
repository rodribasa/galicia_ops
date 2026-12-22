/**
 * Log in to Banco Galicia and read:
 * - Credit card due dates and statement totals.
 * - Statement closing dates.
 * Then create or update the pending Google Tasks reminders.
 *
 * Run: node src/run-cards.js
 * Equivalent command: npm run cards:sync
 * The command loads .env. An import does not load .env or start requests.
 * Use GALICIA_DNI, GALICIA_USUARIO, and GALICIA_PASSWORD for bank login.
 * Use the GOOGLE_TASKS_* configuration documented in googleTasks/client.js.
 * Keep credentials outside source code and logs.
 */
import { config } from 'dotenv';
import { pathToFileURL } from 'node:url';
import { login } from './login.js';
import { fetchCreditCards } from './fetchCreditCards.js';
import { syncCardTasks } from './googleTasks/cardTasks.js';

/**
 * Read card data, close the local bank session, and update Google Tasks.
 *
 * Use process.env for configuration. Call login, fetchCreditCards, and syncCardTasks directly.
 * Always clear the local bank cookies after the card query, including failed queries.
 * Start Google Tasks requests only after the local bank session closes.
 * Print progress and result counts. Do not print card details, dates, amounts, or tokens.
 *
 * @returns {Promise<import('./googleTasks/cardTasks.js').CardTaskSummary>} Task counts after a successful run.
 * @throws {Error} If login, the card query, local cleanup, or task synchronization fails.
 */
export async function runCards() {
  console.error('Signing in...');
  const session = await login(
    process.env.GALICIA_DNI, process.env.GALICIA_USUARIO, process.env.GALICIA_PASSWORD
  );
  let cards;
  try {
    console.error('Querying credit cards overview...');
    cards = await fetchCreditCards(session);
  } finally {
    await session.close();
  }
  const summary = await syncCardTasks(cards);
  console.log(
    `Card Tasks sync complete: ${summary.created} created, ` +
    `${summary.updated} updated, ${summary.unchanged} unchanged.`
  );
  return summary;
}

// Run only when Node executes this file directly. An import exposes runCards without starting it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    config({quiet:true});
    await runCards();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
