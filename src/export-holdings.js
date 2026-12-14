import { config } from 'dotenv';
import { readFile } from 'node:fs/promises';
import { runHoldings } from './run-holdings.js';
import { buildHoldingsRows, createHoldingsSheet } from './holdingsSheets.js';
import { fetchPairFx } from './fetchPairFx.js';

try {
  const useFixture = process.argv.includes('--fixture');
  const dryRun = useFixture || process.argv.includes('--dry-run');
  const date = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Argentina/Buenos_Aires'}).format(new Date());
  if (dryRun) {
    const positions = JSON.parse(await readFile(new URL('../holdings.local.json', import.meta.url), 'utf8'));
    const mepFx = process.argv.includes('--live-fx') ? await fetchPairFx(date, 'USDM_ARS') : 1250;
    console.log(JSON.stringify(buildHoldingsRows(date, positions, mepFx), null, 2));
  } else {
    config({quiet:true});
    const sheet = createHoldingsSheet({
      spreadsheetId:process.env.GOOGLE_SHEETS_ID,
      accessToken:process.env.GOOGLE_SHEETS_ACCESS_TOKEN,
      tab:process.env.GOOGLE_SHEETS_TAB || undefined
    });
    if (await sheet.hasDate(date)) {
      console.error(`Holdings already exported for ${date}; skipping bank login.`);
    } else {
      await sheet.append(date, () => runHoldings({print:() => {}, reportProgress:console.error}));
      console.error('Holdings snapshot sent to Google Sheets.');
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
