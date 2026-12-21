import { config } from 'dotenv';
import { pathToFileURL } from 'node:url';
import { login } from './login.js';
import { fetchFima } from './fetchFima.js';
import { fetchHoldings } from './fetchHoldings.js';
import { fetchMovements } from './fetchMovements.js';

export async function runHoldings({env = process.env, startSession = login, print = () => {}, reportProgress = () => {}} = {}) {
  reportProgress('Signing in and opening Investments...');
  const session = await startSession(env.GALICIA_DNI, env.GALICIA_USUARIO, env.GALICIA_PASSWORD);
  try {
    reportProgress('Querying investment movements...');
    const movements = await fetchMovements(session, {
      investmentAccount:env.GALICIA_INVESTMENT_ACCOUNT,
      initDate:env.GALICIA_MOVEMENTS_INIT_DATE,
      finalDate:env.GALICIA_MOVEMENTS_FINAL_DATE
    });
    reportProgress('Querying CompletarDataFIMA and CompletarDataByA...');
    const [fima, holdings] = await Promise.allSettled([fetchFima(session), fetchHoldings(session)]);
    if (fima.status === 'rejected' || holdings.status === 'rejected') {
      const failures = [];
      if (fima.status === 'rejected') failures.push(`FIMA: ${fima.reason.message}`);
      if (holdings.status === 'rejected') failures.push(`Stocks and bonds: ${holdings.reason.message}`);
      throw new Error(failures.join('\n'));
    }
    const result = {movements, fima:fima.value, holdings:holdings.value};
    print(JSON.stringify(result, null, 2));
    return result;
  } finally {
    await session.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    config({quiet:true});
    await runHoldings({reportProgress:console.error});
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
