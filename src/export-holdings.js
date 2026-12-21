import { config } from 'dotenv';
import { readFile } from 'node:fs/promises';
import { runHoldings } from './run-holdings.js';
import { buildHoldingsRows, createHoldingsSheet } from './googleSheets/holdingsSheets.js';
import { fetchPairFx } from './fetchPairFx.js';
import { createTradesSheet } from './googleSheets/tradesSheets.js';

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
    const tradesSheet = process.env.GOOGLE_TRADES_SHEETS_ID ? createTradesSheet({
      spreadsheetId:process.env.GOOGLE_TRADES_SHEETS_ID,
      accessToken:process.env.GOOGLE_SHEETS_ACCESS_TOKEN
    }) : null;
    const alreadyExported = await sheet.hasDate(date);
    if (alreadyExported && !tradesSheet) {
      console.error(`Holdings already exported for ${date}; skipping bank login.`);
    } else {
      const positions = await runHoldings({reportProgress:console.error});
      if (tradesSheet) {
        const {appended, skipped} = await tradesSheet.append(positions.movements);
        console.error(`Trades export complete: ${appended} appended, ${skipped} skipped.`);
      }
      if (!alreadyExported) {
        await sheet.append(date, async () => positions);
        console.error('Holdings snapshot sent to Google Sheets.');
      } else {
        console.error(`Holdings already exported for ${date}; snapshot unchanged.`);
      }
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
