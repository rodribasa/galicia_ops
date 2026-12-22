/**
 * Read HTML fragments from holdings JSON.
 * - Decode the JSON text.
 * - Collect direct string entries or direct object values.
 * - Load HTML for the desktop position parsers without running page scripts.
 *
 * This helper makes no requests and prints no response data.
 */
import { load } from 'cheerio';

/**
 * Decode holdings JSON and load its HTML fragments with Cheerio.
 *
 * Accept a JSON array, object, or string. Inspect only the direct entries and values.
 * Keep strings whose first non-space character is <. Join those fragments with a newline.
 * The position parser decides which desktop rows belong to the requested holding type.
 *
 * @param {string} response Raw holdings JSON text. Keep it out of logs and committed fixtures.
 * @returns {import('cheerio').CheerioAPI} HTML selector interface. No page scripts run.
 * @throws {Error} If the response is invalid JSON or contains no recognized HTML fragment.
 */
export function loadHoldingsHtml(response) {
  let payload;
  try {
    payload = JSON.parse(response);
  } catch {
    throw new Error('Holdings response is not valid JSON');
  }
  const fragments = (Array.isArray(payload) ? payload : [payload])
    .flatMap(item => typeof item === 'string' ? [item] : Object.values(item ?? {}));
  const html = fragments
    .filter(value => typeof value === 'string' && value.trimStart().startsWith('<'))
    .join('\n');
  if (!html) throw new Error('No HTML fragment found in the holdings JSON');
  return load(html);
}
