/**
 * Read FIMA fund positions from the existing holdings endpoint.
 * - Query /inversiones/CompletarDataFIMA with the local bank session.
 * - Select desktop fund rows, including rows hidden by display styles.
 * - Preserve displayed quantities, prices, balances, and currency labels.
 *
 * Do not run page scripts, merge fund rows, or print response data.
 */
import { loadHoldingsHtml } from './helpers/loadHoldingsHtml.js';

/**
 * @typedef {object} FimaPosition
 * @property {'fima'} group Position group.
 * @property {string} name Fund name from the Fondo column.
 * @property {string|null} shareClass Share class. Null if the Clase column is absent.
 * @property {string} units Units from Cuotapartes, in the source number format.
 * @property {string} unitValue Displayed unit value. Do not convert it to Number.
 * @property {string} marketValue Displayed balance, including any currency prefix.
 * @property {string|null} currency Currency from a column, row class, or the U$D balance prefix.
 */


const fields = new Map([
  ['fondo', 'name'],
  ['clase', 'shareClass'],
  ['cuotapartes', 'units'],
  ['precio', 'unitValue'],
  ['valor por cuotaparte', 'unitValue'],
  ['moneda', 'currency'],
  ['saldo valorizado', 'marketValue']
]);


/**
 * Query FIMA through the existing session and parse its desktop positions.
 * @param {import('./login.js').BankSession} session Open bank session.
 * @returns {Promise<FimaPosition[]>} Parsed fund positions. No console output is produced.
 * @throws {Error} If the session query or desktop parser fails.
 */
export async function fetchFima(session) {
  return parseFima(await session.query('/inversiones/CompletarDataFIMA'));
}

/**
 * Extract fund rows from the supported desktop layouts.
 *
 * Use the displayed headings to map source cells to position fields.
 * Ignore Variación. Keep source decimal strings unchanged and retain distinct rows.
 * A U$D balance overrides a row class that says Pesos.
 * Do not treat a missing table or missing rows as a confirmed empty portfolio.
 *
 * @param {string} response Holdings JSON text containing HTML fragments.
 * @returns {FimaPosition[]} Desktop fund positions in source row order.
 * @throws {Error} If JSON/HTML, table IDs, headings, or required row values are unsupported.
 */
export function parseFima(response) {
  const $ = loadHoldingsHtml(response);
  // Match complete desktop table IDs. Each ID includes a numeric section.
  // Accept FondoFimaDesk and the supported TenenciaFIMADesktop layout only.
  const containers = $('.table-container[id]').filter((_, element) =>
    /^(FondoFimaDesk|TenenciaFIMADesktop)\d+$/.test(element.attribs.id));
  if (!containers.length) throw new Error(
    'HTML received, but no recognized desktop fima holdings table found'
  );

  const positions = containers
    .find('.filaFIMAPesos, .filaFIMADolares, .filaTenenciaFIMA')
    .map((_, element) => {
      const row = $(element);
      const header = row.closest('.table-container').find('.ordenes-titulos').first();
      const headings = row.hasClass('filaTenenciaFIMA') ? header.children() : header.children(
        '.table-detail'
      );
      const cells = row.children('.table-detail');
      if (!headings.length || headings.length !== cells.length) {
        throw new Error('Unrecognized FIMA holdings columns');
      }

      const position = {group:'fima', shareClass:null, currency:null};
      if (row.hasClass('filaFIMAPesos')) position.currency = 'ARS';
      if (row.hasClass('filaFIMADolares')) position.currency = 'USD';
      headings.each((index, heading) => {
        // Replace each whitespace run with one space before comparing heading labels.
        const label = $(heading).text().trim().replace(/\s+/g, ' ').toLowerCase();
        if (label === 'variación') return;
        const field = fields.get(label);
        const value = cells.eq(index).text().trim();
        if (!field || !value) throw new Error('Unrecognized or incomplete FIMA holding row');
        position[field] = value;
      });
      if (!position.name || !position.units || !position.unitValue || !position.marketValue) {
        throw new Error('Incomplete FIMA holding row');
      }
      // A balance that starts with U$D identifies a dollar quote. Ignore letter case.
      // The row class can still say Pesos for that row.
      if (/^U\$D/i.test(position.marketValue)) position.currency = 'USD';
      return position;
    }).get();
  if (!positions.length) throw new Error(
    'No fima holding rows found; empty portfolios are not yet verified'
  );
  return positions;
}
