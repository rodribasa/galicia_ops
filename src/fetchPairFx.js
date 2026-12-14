const endpoint = 'https://www.dolthub.com/api/v1alpha1/rbasa/macroeconomia/main';

export async function fetchPairFx(date, pair) {
  if (typeof date !== 'string' || date.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Expected an ISO date for MEP FX');
  }
  // Only allow currency pair tokens, never SQL syntax in the query literal.
  if (typeof pair !== 'string' || pair !== pair.trim() || !/^[A-Z0-9]+_[A-Z0-9]+$/.test(pair)) {
    throw new Error('Expected a currency pair such as USDM_ARS for MEP FX');
  }
  const url = new URL(endpoint);
  url.searchParams.set('q', `
SELECT
  DATE AS quote_date,
  AVG(rate) AS fx
FROM
  fx_rate
WHERE
  DATE <= '${date}'
AND
  pair = '${pair}'
GROUP BY
  DATE
ORDER BY
  DATE DESC
LIMIT 1
  `);
  const response = await fetch(url, {signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw new Error(`DoltHub MEP query failed (HTTP ${response.status})`);
  const result = await response.json();
  if (result.query_execution_status !== 'Success') throw new Error('DoltHub rejected the MEP query');
  const fx = Number(result.rows?.[0]?.fx);
  if (!Number.isFinite(fx) || fx <= 0) throw new Error(`No valid FX quote for ${pair} on or before ${date}`);
  return fx;
}
