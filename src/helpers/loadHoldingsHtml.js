import { load } from 'cheerio';

export function loadHoldingsHtml(response) {
  let payload;
  try {
    payload = JSON.parse(response);
  } catch {
    throw new Error('Holdings response is not valid JSON');
  }
  const fragments = (Array.isArray(payload) ? payload : [payload])
    .flatMap(item => typeof item === 'string' ? [item] : Object.values(item ?? {}));
  const html = fragments.filter(value => typeof value === 'string' && value.trimStart().startsWith('<')).join('\n');
  if (!html) throw new Error('No HTML fragment found in the holdings JSON');
  return load(html);
}
