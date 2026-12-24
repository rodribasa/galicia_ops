/**
 * Read stock and bond positions from the existing holdings endpoint.
 * - Query /inversiones/CompletarDataByA with the local bank session.
 * - Select supported desktop tables and exclude mobile/drawer copies.
 * - Preserve displayed quantities, prices, and balances as strings.
 *
 * Keep hidden desktop rows and distinct source rows. Do not print responses or run page scripts.
 */
import { loadHoldingsHtml } from './helpers/loadHoldingsHtml.js';

/**
 * @typedef {object} SecurityPosition
 * @property {string} ticker Instrument code from the desktop row.
 * @property {string} name Description cell, or the row description attribute if needed.
 * @property {'stocks'|'bonds'} group Group from the desktop table ID.
 * @property {string} quantity Displayed quantity. Preserve its decimal format.
 * @property {string|null} price First displayed price subcolumn. Null if it is empty.
 * @property {string|null} ppc Average purchase price from the third price subcolumn.
 * @property {string|null} rendimiento Bank-reported monetary return, separate from daily variation.
 * @property {string|null} marketValue Displayed balance cell. Null if it is empty.
 */

/**
 * Query securities holdings and parse the supported desktop positions.
 * @param {import('./login.js').BankSession} session Open bank session.
 * @returns {Promise<SecurityPosition[]>} Parsed stock and bond positions. No output is printed.
 * @throws {Error} If the session query or desktop parser fails.
 */

export async function fetchHoldings(session) {
  return parseHoldings(await session.query('/inversiones/CompletarDataByA'));
}

/**
 * Extract securities positions from the supported desktop HTML tables.
 *
 * Use data-ticker and the description cell to identify each row.
 * Read quantity, first price subcolumn, and balance from their existing source cells.
 * Keep hidden desktop rows. Ignore nested rows that belong to another table.
 * Do not merge positions by ticker or account, and do not convert their amounts.
 * A missing table or missing rows does not confirm an empty portfolio.
 *
 * @param {string} response Holdings JSON text containing HTML fragments.
 * @returns {SecurityPosition[]} Parsed rows in source table order.
 * @throws {Error} If JSON/HTML is invalid or required tables/row values are missing.
 */
export function parseHoldings(response) {
  const $ = loadHoldingsHtml(response);
  const positions = [];
  // Match full desktop IDs ending in Acciones or Bonos after the numeric section.
  // Other IDs, including mobile and drawer copies, do not match.
  const containers = $('.table-container[id]').filter((_, element) =>
    /^TenenciaByADesktopPesos\d+(Acciones|Bonos)$/.test(element.attribs.id));
  if (!containers.length) throw new Error(
    'HTML received, but no recognized desktop securities holdings table found'
  );

  containers.each((_, element) => {
    const container = $(element);
    const group = container.attr('id').endsWith('Acciones') ? 'stocks' : 'bonds';
    container.find('.filaTenenciaByA').each((_, element) => {
      const row = $(element);
      if (row.closest('.table-container')[0] !== container[0]) return;
      const cells = row.children();
      const ticker = row.attr('data-ticker');
      const name = cells.eq(0).find('.column-description').text().trim() || row.attr(
        'data-descripcionespecie'
      );
      const quantity = cells.eq(1).text().trim();
      if (!ticker || !name || !quantity || cells.length < 5) {
        throw new Error('Incomplete stock or bond holding row');
      }
      const prices = cells.eq(2).children();
      // The amount is direct text. The nested description contains the percentage.
      const amount = cells.eq(3).contents().filter((_, node) => node.type === 'text').text().trim();
      positions.push({
        ticker, name, group, quantity,
        price:prices.first().text().trim() || null,
        ppc:prices.eq(2).text().trim() || null,
        // Accept an optional sign and peso prefix, dot grouping and a decimal comma.
        // Reject percentages and placeholders so they cannot be exported as money.
        rendimiento:/^[+-]?\s*(?:\$|ARS)?\s*\d[\d.]*(?:,\d+)?$/.test(amount) ? amount : null,
        marketValue:cells.eq(4).find('.table-detail').first().text().trim() || null
      });
    });
  });
  if (!positions.length) throw new Error(
    'No securities holding rows found; empty portfolios are not yet verified'
  );
  return positions;
}
