import { loadHoldingsHtml } from './helpers/loadHoldingsHtml.js';

export async function fetchHoldings(session) {
  return parseHoldings(await session.query('/inversiones/CompletarDataByA'));
}

export function parseHoldings(response) {
  const $ = loadHoldingsHtml(response);
  const positions = [];
  const containers = $('.table-container[id]').filter((_, element) =>
    /^TenenciaByADesktopPesos\d+(Acciones|Bonos)$/.test(element.attribs.id));
  if (!containers.length) throw new Error('HTML received, but no recognized desktop securities holdings table found');

  containers.each((_, element) => {
    const container = $(element);
    const group = container.attr('id').endsWith('Acciones') ? 'stocks' : 'bonds';
    container.find('.filaTenenciaByA').each((_, element) => {
      const row = $(element);
      if (row.closest('.table-container')[0] !== container[0]) return;
      const cells = row.children();
      const ticker = row.attr('data-ticker');
      const name = cells.eq(0).find('.column-description').text().trim() || row.attr('data-descripcionespecie');
      const quantity = cells.eq(1).text().trim();
      if (!ticker || !name || !quantity || cells.length < 5) {
        throw new Error('Incomplete stock or bond holding row');
      }
      positions.push({
        ticker, name, group, quantity,
        price:cells.eq(2).children().first().text().trim() || null,
        marketValue:cells.eq(4).find('.table-detail').first().text().trim() || null
      });
    });
  });
  if (!positions.length) throw new Error('No securities holding rows found; empty portfolios are not yet verified');
  return positions;
}
