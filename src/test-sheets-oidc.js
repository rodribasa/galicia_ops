import { isDeepStrictEqual } from 'node:util';

try {
  const spreadsheetId = process.env.GOOGLE_SHEETS_TEST_ID;
  const accessToken = process.env.GOOGLE_SHEETS_ACCESS_TOKEN;
  if (!spreadsheetId || !accessToken) {
    throw new Error('Set GOOGLE_SHEETS_TEST_ID and supply the OIDC access token');
  }

  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values`;
  const headers = {Authorization:`Bearer ${accessToken}`};
  const values = [[
    'OIDC_TEST',
    `${process.env.GITHUB_RUN_ID ?? 'local'}-${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`,
    '9007199254740993.2500',
    '0.00000100',
    '1.234,500000'
  ]];

  // Append to the first tab of the dedicated test spreadsheet; keep the row for inspection.
  const write = await fetch(`${baseUrl}/A:E:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method:'POST',
    headers:{...headers, 'Content-Type':'application/json'},
    body:JSON.stringify({majorDimension:'ROWS', values}),
    signal:AbortSignal.timeout(30000)
  });
  if (!write.ok) throw new Error(`Sheets test write failed (HTTP ${write.status})`);
  const {updates} = await write.json();
  if (!updates?.updatedRange || updates.updatedRows !== 1 || updates.updatedCells !== 5) {
    throw new Error('Sheets test write did not confirm the expected row');
  }

  const read = await fetch(
    `${baseUrl}/${encodeURIComponent(updates.updatedRange)}?valueRenderOption=UNFORMATTED_VALUE`,
    {headers, signal:AbortSignal.timeout(30000)}
  );
  if (!read.ok) throw new Error(`Sheets test read failed (HTTP ${read.status})`);
  const result = await read.json();
  if (!isDeepStrictEqual(result.values, values)) {
    throw new Error('Sheets test failed: returned strings or decimal precision differ');
  }
  console.log('Google Sheets OIDC test passed: synthetic row read back with exact decimal strings.');
} catch {
  // Never print tokens, response bodies, spreadsheet contents, or request URLs.
  console.error('Google Sheets OIDC test failed. Check the test secret, sharing, IAM permissions and API access.');
  process.exitCode = 1;
}
