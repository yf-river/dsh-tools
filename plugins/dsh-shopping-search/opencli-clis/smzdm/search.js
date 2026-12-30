/** SMZDM search — adapted to the 2026-12 `.feed-deal-card` layout (packaged adapter still queries `li.feed-row-wide`). */
import { cli, Strategy } from '@jackwener/opencli/registry';
import { ArgumentError, CommandExecutionError } from '@jackwener/opencli/errors';

const MAX_LIMIT = 100;

function parseLimit(raw) {
  if (raw == null) return 20;
  const parsed = typeof raw === 'number' ? raw : /^\d+$/.test(String(raw)) ? Number(raw) : NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) throw new ArgumentError(`--limit must be an integer between 1 and ${MAX_LIMIT}`);
  return parsed;
}

function buildExtractJs(limit) {
  return `(() => {
    const clean = (v) => (v || '').replace(/\\s+/g, ' ').trim();
    const cards = document.querySelectorAll('.feed-deal-card');
    const results = [];
    for (const card of cards) {
      if (results.length >= ${limit}) break;
      const titleLink = card.querySelector('.feed-deal-card__title a');
      const rawHref = titleLink ? titleLink.getAttribute('href') || '' : '';
      if (!titleLink || !rawHref) continue;
      let url;
      try {
        const parsed = new URL(rawHref, 'https://www.smzdm.com');
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
        if (parsed.hostname !== 'www.smzdm.com' && parsed.hostname !== 'smzdm.com' && parsed.hostname !== 'post.smzdm.com') continue;
        parsed.protocol = 'https:';
        parsed.hash = '';
        url = parsed.toString();
      } catch { continue; }
      const title = clean(titleLink.getAttribute('title') || titleLink.textContent);
      if (!title) continue;
      const integer = clean(card.querySelector('.feed-deal-price__integer')?.textContent);
      const decimal = clean(card.querySelector('.feed-deal-price__decimal')?.textContent);
      const note = clean(card.querySelector('.feed-deal-price__info')?.textContent);
      const original = clean(card.querySelector('.feed-deal-price__original')?.textContent).replace(/^原价/, '');
      const price = integer ? ('¥' + integer + (decimal && decimal !== '00' ? decimal.startsWith('.') ? decimal : '.' + decimal : '')) : clean(card.querySelector('.feed-deal-price__main')?.textContent);
      const mall = clean(card.querySelector('.feed-deal-card-footer__mall')?.textContent);
      const publishTime = clean(card.querySelector('.feed-deal-card-footer__publish-time')?.textContent);
      const stats = clean(card.querySelector('.feed-deal-card-footer__stats')?.textContent);
      const tags = [...card.querySelectorAll('.feed-deal-card__tags .feed-horizontal-tag')].map((t) => clean(t.textContent)).filter(Boolean).join(' / ');
      results.push({ rank: results.length + 1, title, price, price_note: note || undefined, original_price: original || undefined, mall: mall || '', updated_at: publishTime || '', stats: stats || '', tags: tags || undefined, url });
    }
    return results.slice(0, ${limit});
  })()`;
}

export const smzdmSearchCommand = cli({
  site: 'smzdm',
  name: 'search',
  access: 'read',
  description: '什么值得买搜索好价（适配 2026-12 卡片布局）',
  domain: 'www.smzdm.com',
  strategy: Strategy.COOKIE,
  args: [
    { name: 'query', required: true, positional: true, help: 'Search keyword' },
    { name: 'limit', type: 'int', default: 20, help: 'Number of results' },
  ],
  columns: ['rank', 'title', 'price', 'mall', 'updated_at', 'url'],
  func: async (page, kwargs) => {
    const limit = parseLimit(kwargs.limit);
    if (!String(kwargs.query || '').trim()) throw new ArgumentError('query is required');
    const q = encodeURIComponent(String(kwargs.query).trim());
    await page.goto(`https://search.smzdm.com/?c=home&s=${q}&v=b`);
    await page.wait(3);
    const rows = await page.evaluate(buildExtractJs(limit));
    if (!Array.isArray(rows)) throw new CommandExecutionError('SMZDM search extraction did not return an array');
    return rows.map((r) => { const out = {}; for (const [k, v] of Object.entries(r)) if (v !== undefined) out[k] = v; return out; });
  },
});

export const __test__ = { buildExtractJs, parseLimit };
