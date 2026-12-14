import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPairFx } from '../src/fetchPairFx.js';

test('uses the requested date and currency pair with a synthetic quote', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    const query = url.searchParams.get('q');
    assert.equal(query.replace(/\s+/g, ' ').trim(),
      "SELECT DATE AS quote_date, AVG(rate) AS fx FROM fx_rate WHERE DATE <= '2026-12-13' AND pair = 'USD_ARS' GROUP BY DATE ORDER BY DATE DESC LIMIT 1");
    return {ok:true, json:async () => ({query_execution_status:'Success', rows:[{fx:'1250.50'}]})};
  });
  assert.equal(await fetchPairFx('2026-12-13', 'USD_ARS'), 1250.5);
});

test('rejects SQL injection and non-string inputs before calling fetch', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected request');
  });
  for (const date of ["2026-12-13' OR 1=1 --", '2026-12-13\n', null,
    {toString:() => '2026-12-13'}]) {
    await assert.rejects(fetchPairFx(date, 'USDM_ARS'), /Expected an ISO date/);
  }
  for (const pair of ["USDM_ARS' OR 1=1 --", 'USDM_ARS; DROP TABLE fx_rate',
    'USDM_ARS\n', 'USDM_ARS\\', '', undefined, {toString:() => 'USDM_ARS'}]) {
    await assert.rejects(fetchPairFx('2026-12-13', pair), /Expected a currency pair/);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});
