const endpoint = 'https://www.dolthub.com/api/v1alpha1/rbasa/macroeconomia/main';

/** Return the official USD/ARS bid/ask midpoint on the exact requested date. */
export async function fetchOfficialFx(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new Error('Expected a valid ISO date for official FX');
  }
  const url = new URL(endpoint);
  url.searchParams.set('q', `
SELECT
  DATE AS quote_date,
  AVG(rate) AS fx
FROM
  fx_rate
WHERE
  DATE = '${date}'
AND
  pair = 'USD_ARS'
AND
  kind IN ('bid', 'ask')
GROUP BY
  DATE
HAVING
  COUNT(DISTINCT kind) = 2
AND
  COUNT(rate) = 2
AND
  MIN(rate) > 0
  `);
  const response = await fetch(url, {signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw new Error(`DoltHub official FX query failed (HTTP ${response.status})`);
  const result = await response.json();
  if (result.query_execution_status !== 'Success') throw new Error('DoltHub rejected the official FX query');
  const quote = result.rows?.[0];
  const fx = Number(quote?.fx);
  if (quote?.quote_date !== date || !Number.isFinite(fx) || fx <= 0) {
    throw new Error(`No complete official USD/ARS bid/ask quote on ${date}`);
  }
  return fx;
}
