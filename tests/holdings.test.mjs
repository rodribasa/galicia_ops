import { buildHoldingsRows } from '../src/googleSheets/holdingsSheets.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchFima, parseFima } from '../src/fetchFima.js';
import { fetchHoldings, parseHoldings } from '../src/fetchHoldings.js';
import { runHoldings } from '../src/run-holdings.js';

// Invented values in the stock/bond HTML structure observed in the supplied response.
const securitiesHtml = `
<div class="table-container" id="TenenciaByADesktopPesos12Acciones">
  <div class="table-row filaTenenciaByA" style="display:none" data-ticker="DEMO" data-descripcionespecie="Synthetic stock">
    <div class="table-detail"><strong>DEMO</strong><div class="column-description">Synthetic &amp; stock</div></div>
    <div class="table-detail">9.007.199.254.740.993,2500</div>
    <div class="table-detail"><div>$ 1.234,50</div><div>2%</div><div>$ 900,00</div></div>
    <div class="table-detail">
      $ 100,00
      <div class="ellip column-description">
        <span class="glyphicon glyphicon-arrow-up"></span>
        <span>10%</span>
      </div>
    </div>
    <div class="dropdown"><div class="table-detail">$ 50.000,00</div><div><button>Actions</button></div></div>
  </div>
</div>`;
const securitiesResponse = JSON.stringify([{desktop:securitiesHtml}, {
  mobile:securitiesHtml.replace('Desktop','Mobile').replace('DEMO','MOBILE'),
  drawer:'<div class="filaTenenciaByA" data-ticker="DRAWER"></div>'
}]);
const expectedHoldings = [{ticker:'DEMO', name:'Synthetic & stock', group:'stocks',
  quantity:'9.007.199.254.740.993,2500', price:'$ 1.234,50', ppc:'$ 900,00', rendimiento:'$ 100,00', marketValue:'$ 50.000,00'}];

// Provisional FIMA contract; no real FIMA HTML sample has been supplied.
const fimaResponse = JSON.stringify([{desktop:`
<div class="table-container" id="TenenciaFIMADesktop12">
  <div class="ordenes-titulos"><div>Fondo</div><div>Clase</div><div>Cuotapartes</div>
    <div>Valor por cuotaparte</div><div>Moneda</div><div>Saldo valorizado</div></div>
  <div class="table-row filaTenenciaFIMA"><div class="table-detail">Synthetic fund</div>
    <div class="table-detail">A</div><div class="table-detail">0,00000100</div>
    <div class="table-detail">1,2500</div><div class="table-detail">ARS</div>
    <div class="table-detail">0,00000125</div></div>
</div>`}]);
const expectedFima = [{group:'fima', name:'Synthetic fund', shareClass:'A', units:'0,00000100',
  unitValue:'1,2500', currency:'ARS', marketValue:'0,00000125'}];

test('extracts hidden desktop holdings, preserves precision and excludes mobile/drawer rows', () => {
  assert.deepEqual(parseHoldings(securitiesResponse), expectedHoldings);
  const bonds = securitiesResponse.replaceAll('Acciones', 'Bonos');
  assert.equal(parseHoldings(bonds)[0].group, 'bonds');
});

test('exports PPC and bank return separately from daily variation after FX', () => {
  const holdings = parseHoldings(securitiesResponse.replace('$ 100,00', '-$ 35,00').replace('10%', '-3,50%').replaceAll('Acciones', 'Bonos'));
  const {headers, values} = buildHoldingsRows('2026-01-01', {holdings, fima:expectedFima}, 1200);
  assert.deepEqual(headers.slice(9), ['FX', 'PPC', 'Rendimiento Galicia']);
  assert.deepEqual(values[0].slice(9), [1200, '', '']);
  assert.deepEqual(values[1].slice(9), [1200, '900,00', '-35,00']);
});

test('keeps a zero monetary return when the percentage is missing', () => {
  const [row] = parseHoldings(securitiesResponse.replace('$ 100,00', '$0,00').replace('10%', ''));
  assert.equal(row.rendimiento, '$0,00');
});

test('leaves missing PPC and return empty without substituting daily variation', () => {
  const [row] = parseHoldings(securitiesResponse.replace('<div>$ 900,00</div>', '').replace('$ 100,00', ''));
  assert.equal(row.ppc, null);
  assert.equal(row.rendimiento, null);
});

test('rejects partial, empty and unexpected responses instead of returning incomplete rows', () => {
  for (const response of [JSON.stringify([]), JSON.stringify({error:'expired'}),
    securitiesResponse.replace('data-ticker', 'data-unknown'),
    securitiesResponse.replace('>9.007.199.254.740.993,2500<', '><')]) {
    assert.throws(() => parseHoldings(response));
  }
});

test('extracts FIMA fields by column labels and keeps the received decimal strings', () => {
  assert.deepEqual(parseFima(fimaResponse), expectedFima);
  assert.throws(() => parseFima(fimaResponse.replace('Cuotapartes','Unexpected')));
});

test('extracts FIMA from nested desktop tables without including the mobile copy', () => {
  const desktop = `<div class="table-container hidden-xs" id="FondoFimaDesk12">
    <div class="table-container">
      <div class="ordenes-titulos"><div class="table-detail">Fondo</div><div class="table-detail">Cuotapartes</div>
        <div class="table-detail">Precio</div><div class="table-detail">Variación</div>
        <div class="table-detail">Saldo valorizado</div><div></div></div>
      <div class="table-row filaFIMAPesos" style="display:none">
        <div class="table-detail">Synthetic fund</div><div class="table-detail">12,00000100</div>
        <div class="table-detail">1,2500</div><div class="table-detail"><span>2%</span></div>
        <div class="table-detail">$ 15,00</div><div class="dropdown">Actions</div>
      </div>
    </div>
  </div>`;
  const mobile = desktop.replace('FondoFimaDesk', 'FondoFimaMobile').replace('Synthetic fund', 'Mobile copy');
  assert.deepEqual(parseFima(JSON.stringify({html:desktop + mobile})), [{
    group:'fima', name:'Synthetic fund', shareClass:null, units:'12,00000100',
    unitValue:'1,2500', currency:'ARS', marketValue:'$ 15,00'
  }]);
  const dollars = desktop.replace('$ 15,00', 'U$D 15,00').replace('>1,2500<', '>U$D 1,2500<');
  assert.equal(parseFima(JSON.stringify({html:dollars}))[0].currency, 'USD');
});

test('query functions return positions without printing raw responses', async () => {
  const requested = [];
  const session = {query:async path => {
    requested.push(path);
    return path.endsWith('FIMA') ? fimaResponse : securitiesResponse;
  }};
  assert.deepEqual(await fetchFima(session), expectedFima);
  assert.deepEqual(await fetchHoldings(session), expectedHoldings);
  assert.deepEqual(requested, ['/inversiones/CompletarDataFIMA', '/inversiones/CompletarDataByA']);
});

test('runner prints and returns the structured result, closing before it returns', async () => {
  let closed = false;
  const outputs = [];
  const env = {GALICIA_DNI:'synthetic-document', GALICIA_USUARIO:'synthetic-user', GALICIA_PASSWORD:'1234'};
  const result = await runHoldings({env, startSession:async (...credentials) => {
    assert.deepEqual(credentials, Object.values(env));
    return {query:async path => path.endsWith('FIMA') ? fimaResponse : securitiesResponse,
      close:async () => {closed = true;}};
  }, print:output => outputs.push(output)});
  assert.equal(closed, true);
  assert.deepEqual(result, {fima:expectedFima, holdings:expectedHoldings});
  assert.equal(outputs.length, 1);
  assert.deepEqual(JSON.parse(outputs[0]), result);
  assert.ok(!outputs[0].includes('<div'));
});

test('runner still queries stocks and bonds when FIMA HTML has an unknown layout', async () => {
  let closed = false;
  const requested = [];
  await assert.rejects(runHoldings({startSession:async () => ({
    query:async path => {
      requested.push(path);
      return path.endsWith('FIMA') ? JSON.stringify({desktop:'<div>Unrecognized layout</div>'}) : securitiesResponse;
    },
    close:async () => {closed = true;}
  }), print:() => assert.fail('Partial results must not be printed')}),
  /FIMA: HTML received, but no recognized desktop fima holdings table found/);
  assert.deepEqual(requested, ['/inversiones/CompletarDataFIMA', '/inversiones/CompletarDataByA']);
  assert.equal(closed, true);
});
