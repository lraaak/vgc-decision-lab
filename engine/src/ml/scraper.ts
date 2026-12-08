import fs from 'fs';
import path from 'path';

interface ReplaySearchEntry {
  id: string;
  format: string;
  players: string[];
  rating: number | null;
  uploadtime: number;
}

interface ScrapeOptions {
  format: string;
  fallbackFormats: string[];
  limit: number;
  minRating: number;
  delayMs: number;
  outDir: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function parseCliArgs(): ScrapeOptions {
  const args = process.argv.slice(2);
  const opts: ScrapeOptions = {
    format: 'gen9championsvgc2026regmc',
    fallbackFormats: ['gen9vgc2025regi', 'gen9vgc2025regg', 'gen9vgc2025regh'],
    limit: 300,
    minRating: 1600,
    delayMs: 250,
    outDir: path.resolve(process.cwd(), 'data/replays')
  };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--format' && args[i + 1]) opts.format = args[++i];
    else if (args[i] === '--fallbackFormats' && args[i + 1]) {
      opts.fallbackFormats = args[++i].split(',').map(s => s.trim()).filter(Boolean);
    } else if (args[i] === '--limit' && args[i + 1]) opts.limit = parseInt(args[++i], 10) || 200;
    else if (args[i] === '--minRating' && args[i + 1]) opts.minRating = parseInt(args[++i], 10) || 1500;
    else if (args[i] === '--delayMs' && args[i + 1]) opts.delayMs = parseInt(args[++i], 10) || 250;
    else if (args[i] === '--out' && args[i + 1]) opts.outDir = path.resolve(args[++i]);
  }

  return opts;
}

async function fetchJsonWithRetry<T>(url: string, retries = 3): Promise<T | null> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'VGC-Decision-Lab-Replay-Research/1.0' }
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      if (attempt === retries) {
        console.warn(`  [Warn] Failed to fetch ${url}: ${(err as Error).message}`);
        return null;
      }
      await sleep(500 * attempt);
    }
  }
  return null;
}

async function scrapeFormat(
  format: string,
  targetCount: number,
  minRating: number,
  delayMs: number,
  outDir: string
): Promise<number> {
  const formatDir = path.join(outDir, format);
  if (!fs.existsSync(formatDir)) fs.mkdirSync(formatDir, { recursive: true });

  console.log(`\n🔍 Searching Showdown replays for format="${format}" (minRating=${minRating}, target=${targetCount})...`);
  let saved = 0;
  let skippedExisting = 0;

  for (let page = 1; page <= 40 && saved < targetCount; page++) {
    const searchUrl = `https://replay.pokemonshowdown.com/search.json?format=${encodeURIComponent(format)}&page=${page}`;
    const list = await fetchJsonWithRetry<ReplaySearchEntry[]>(searchUrl);
    if (!list || list.length === 0) break;

    // Prioritize highest-rated replays on each page first
    const sortedList = [...list].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));

    for (const item of sortedList) {
      if (saved >= targetCount) break;
      const rating = item.rating ?? 0;
      if (rating < minRating && minRating > 0) continue;

      const destPath = path.join(formatDir, `${item.id}.json`);
      if (fs.existsSync(destPath)) {
        skippedExisting++;
        saved++;
        continue;
      }

      await sleep(delayMs);
      const replayUrl = `https://replay.pokemonshowdown.com/${encodeURIComponent(item.id)}.json`;
      const replayData = await fetchJsonWithRetry<any>(replayUrl);
      if (replayData && replayData.log) {
        fs.writeFileSync(destPath, JSON.stringify(replayData), 'utf-8');
        saved++;
        if (saved % 25 === 0 || saved === targetCount) {
          console.log(`  [${format}] Saved ${saved}/${targetCount} replays (last rating: ${rating})`);
        }
      }
    }

    await sleep(delayMs);
  }

  console.log(`✅ Finished "${format}": ${saved} replays ready (${skippedExisting} already cached).`);
  return saved;
}

async function main() {
  const opts = parseCliArgs();
  console.log('=== VGC Decision Lab — Showdown Replay Scraper ===');

  let total = await scrapeFormat(opts.format, opts.limit, opts.minRating, opts.delayMs, opts.outDir);

  // If high-Elo (>=1600) primary replays didn't fill the target, step down to 1550 on primary Reg M-C first
  if (total < opts.limit && opts.minRating > 1550) {
    console.log(`\nPrimary "${opts.format}" at >=${opts.minRating} Elo yielded ${total}/${opts.limit}. Expanding primary Reg M-C to >=1550 Elo...`);
    total = await scrapeFormat(opts.format, opts.limit, 1550, opts.delayMs, opts.outDir);
  }

  // Backfill with Gen 9 VGC Doubles formats if primary format had fewer than targetCount replays
  if (total < opts.limit && opts.fallbackFormats.length > 0) {
    console.log(`\nPrimary format "${opts.format}" yielded ${total}/${opts.limit} replays. Backfilling from Gen 9 VGC Doubles...`);
    for (const fb of opts.fallbackFormats) {
      if (total >= opts.limit) break;
      const needed = opts.limit - total;
      const got = await scrapeFormat(fb, needed, opts.minRating, opts.delayMs, opts.outDir);
      total += got;
    }
  }

  console.log(`\n🎉 Scraping complete! Total replays available: ${total} in ${opts.outDir}`);
  console.log('Next step: run `npm run ml:parse` to build meta_priors.json and replays_turns.jsonl.');
}

if (process.argv[1] && process.argv[1].includes('scraper')) {
  main().catch(err => {
    console.error('Scraper failed:', err);
    process.exit(1);
  });
}
