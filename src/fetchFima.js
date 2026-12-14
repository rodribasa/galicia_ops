import { loadHoldingsHtml } from './helpers/loadHoldingsHtml.js';

const fields = new Map([
  ['fondo', 'name'],
  ['clase', 'shareClass'],
  ['cuotapartes', 'units'],
  ['precio', 'unitValue'],
  ['valor por cuotaparte', 'unitValue'],
  ['moneda', 'currency'],
  ['saldo valorizado', 'marketValue']
]);

export async function fetchFima(session) {
  return parseFima(await session.query('/inversiones/CompletarDataFIMA'));
}

export function parseFima(response) {
  const $ = loadHoldingsHtml(response);
  const containers = $('.table-container[id]').filter((_, element) =>
    /^(FondoFimaDesk|TenenciaFIMADesktop)\d+$/.test(element.attribs.id));
  if (!containers.length) throw new Error('HTML received, but no recognized desktop fima holdings table found');

  const positions = containers.find('.filaFIMAPesos, .filaFIMADolares, .filaTenenciaFIMA').map((_, element) => {
    const row = $(element);
    const header = row.closest('.table-container').find('.ordenes-titulos').first();
    const headings = row.hasClass('filaTenenciaFIMA') ? header.children() : header.children('.table-detail');
    const cells = row.children('.table-detail');
    if (!headings.length || headings.length !== cells.length) {
      throw new Error('Unrecognized FIMA holdings columns');
    }

    const position = {group:'fima', shareClass:null, currency:null};
    if (row.hasClass('filaFIMAPesos')) position.currency = 'ARS';
    if (row.hasClass('filaFIMADolares')) position.currency = 'USD';
    headings.each((index, heading) => {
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
    // The row class can say Pesos even when the bank quotes the fund in dollars.
    if (/^U\$D/i.test(position.marketValue)) position.currency = 'USD';
    return position;
  }).get();
  if (!positions.length) throw new Error('No fima holding rows found; empty portfolios are not yet verified');
  return positions;
}
