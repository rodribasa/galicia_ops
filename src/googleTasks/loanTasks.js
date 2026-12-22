/**
 * Create or update the pending loan reminder in Google Tasks.
 * Match the title without case or surrounding spaces. Ignore completed tasks.
 * Include the requested amounts in managed notes. Exclude loan and account identifiers.
 */
import { syncPendingTasks } from './taskSync.js';

/**
 * Prepare the loan reminder without sending requests.
 * @param {import('../fetchLoan.js').Loan} loan Parsed installment date.
 * @returns {import('./taskSync.js').DesiredTask[]} One reminder at midnight UTC.
 * @throws {Error} If the date is missing or invalid.
 */
export function buildLoanTasks(loan) {
  const date = loan?.nextDueDate;
  const group = loan?.group;
  if (typeof group !== 'string' || !group.trim() || group.length > 100 || /[\r\n]/.test(group)) {
    throw new Error('Missing or invalid loan reminder group');
  }
  // Require YYYY-MM-DD before conversion. Reject calendar dates that normalize.
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new Error('Missing or invalid loan reminder date');
  }
  const shown = value => value == null ? 'No informado' : value;
  const amountInUnits = loan.totalAmountSpecie == null ? 'No informado' :
    `${loan.totalAmountSpecie} ${shown(loan.currencyEspecieQuotationDescription)}`;
  const details = [
    `Cuota: ${shown(loan.installmentNumber)}`,
    `Importe de la cuota: ${shown(loan.totalAmountFormated)}`,
    `Importe en unidades: ${amountInUnits}`,
    `TNA: ${loan.tna == null ? 'No informado' : `${loan.tna}%`}`,
    `Saldo pendiente (formateado): ${shown(loan.remainingAmountFormated)}`,
    `Saldo pendiente: ${shown(loan.remainingAmount)}`
  ].join('\n');
  return [{
    title:`Vencimiento Prestamo ${group.trim()}`,
    due:`${date}T00:00:00.000Z`,
    block:`[Galicia Ops]\n${details}\n[/Galicia Ops]`
  }];
}

/**
 * Update one matching pending task or create it when no pending task matches.
 * Preserve completed tasks and personal notes. Stop if pending matches are ambiguous.
 * @param {import('../fetchLoan.js').Loan} loan Parsed installment date.
 * @param {object} [options] Runtime configuration.
 * @param {import('./client.js').TasksEnvironment} [options.env=process.env]
 *   OAuth credentials and target list title.
 * @returns {Promise<import('./taskSync.js').TaskSummary>} Counts only.
 * @throws {Error} If the date, authentication, list, or task request is invalid.
 */
export async function syncLoanTask(loan, {env = process.env} = {}) {
  return syncPendingTasks(buildLoanTasks(loan), {env});
}
