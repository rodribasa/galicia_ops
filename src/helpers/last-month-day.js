/**
 * Check the last calendar day of the month in Buenos Aires.
 * Use local date arithmetic only. Do not call external services.
 * Direct execution prints should_run for the workflow output file.
 */
import { pathToFileURL } from 'node:url';

/**
 * Compare the local day with the number of days in that month.
 * Include weekends and holidays. February follows the calendar leap-year rules.
 * @param {Date} [now=new Date()] Current instant, interpreted in Buenos Aires.
 * @returns {boolean} True on the last calendar day of the month.
 * @throws {RangeError} If now is an invalid date.
 */
export function isLastMonthDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone:'America/Argentina/Buenos_Aires', year:'numeric', month:'2-digit', day:'2-digit'
  }).formatToParts(now);
  const value = type => Number(parts.find(part => part.type === type).value);
  const lastDay = new Date(Date.UTC(value('year'), value('month'), 0)).getUTCDate();
  return value('day') === lastDay;
}

// Import does not run the check or print workflow output.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`should_run=${isLastMonthDay()}`);
}
