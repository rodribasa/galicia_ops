/**
 * Read the next loan due date and synchronize its Google Tasks reminder.
 * Run: npm run loan:sync
 * Load .env only when executed directly. Import does not start requests.
 * Use the same GALICIA_* and GOOGLE_TASKS_* configuration as run-cards.js.
 */
import { config } from 'dotenv';
import { pathToFileURL } from 'node:url';
import { login } from './login.js';
import { fetchLoan } from './fetchLoan.js';
import { syncLoanTask } from './googleTasks/loanTasks.js';

/**
 * Log in without Investments SSO and query the loan.
 * Close the local bank session before synchronizing the reminder in Google Tasks.
 * Always close the bank session after the query. Print progress and counts only.
 * @returns {Promise<import('./googleTasks/taskSync.js').TaskSummary>} Task counts.
 * @throws {Error} If login, the query, cleanup, or synchronization fails.
 */
export async function runLoan() {
  console.error('Signing in...');
  const session = await login(
    process.env.GALICIA_DNI, process.env.GALICIA_USUARIO, process.env.GALICIA_PASSWORD,
    {openInvestments:false}
  );
  let loan;
  try {
    console.error('Querying next loan installment...');
    loan = await fetchLoan(session);
  } finally {
    await session.close();
  }
  const summary = await syncLoanTask(loan);
  console.log(
    `Loan Tasks sync complete: ${summary.created} created, ` +
    `${summary.updated} updated, ${summary.unchanged} unchanged.`
  );
  return summary;
}

// Import exposes the function. Direct execution loads configuration and starts work.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    config({quiet:true});
    await runLoan();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
