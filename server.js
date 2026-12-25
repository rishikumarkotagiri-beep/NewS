import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

// Load snapshot data module as instant fallback when offline or feeds fail
import { INITIAL_SNAPSHOT } from './public/data/snapshot.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// Direct publisher RSS feeds (real article URLs + rich summaries so full articles render inside our app!)
const SECTION_FEEDS = {
  world: [
    { source: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
    { source: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
    { source: 'The Hindu', url: 'https://www.thehindu.com/news/international/feeder/default.rss' },
  ],
  politics: [
    { source: 'The Hindu', url: 'https://www.thehindu.com/news/national/feeder/default.rss' },
    { source: 'BBC Politics', url: 'https://feeds.bbci.co.uk/news/politics/rss.xml' },
    { source: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
  ],
  games: [
    { source: 'The Hindu Sport', url: 'https://www.thehindu.com/sport/cricket/feeder/default.rss' },
    { source: 'IGN', url: 'https://feeds.feedburner.com/ign/games-all' },
    { source: 'GameSpot', url: 'https://www.gamespot.com/feeds/mashup/' },
  ],
  india: [
    { source: 'The Hindu', url: 'https://www.thehindu.com/news/national/feeder/default.rss' },
    { source: 'Economic Times', url: 'https://economictimes.indiatimes.com/news/india/rssfeeds/81582957.cms' },
    { source: 'Livemint', url: 'https://www.livemint.com/rss/news' },
  ],
  markets: [
    { source: 'Livemint', url: 'https://www.livemint.com/rss/markets' },
    { source: 'Economic Times', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms' },
    { source: 'The Hindu Business', url: 'https://www.thehindu.com/business/markets/feeder/default.rss' },
  ],
  bullion: [
    { source: 'Economic Times', url: 'https://economictimes.indiatimes.com/markets/commodities/rssfeeds/1808152121.cms' },
    { source: 'Livemint Money', url: 'https://www.livemint.com/rss/money' },
    { source: 'The Hindu Business', url: 'https://www.thehindu.com/business/Economy/feeder/default.rss' },
  ],
  movies: [
    { source: 'The Hindu Cinema', url: 'https://www.thehindu.com/entertainment/movies/feeder/default.rss' },
    { source: 'BBC Culture', url: 'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml' },
    { source: 'The Hindu Ent.', url: 'https://www.thehindu.com/entertainment/feeder/default.rss' },
  ],
};

// Lightweight RSS XML parser (zero dependencies)
function decodeEntities(str = '') {
  let out = String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#160;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : ' ';
    });

  // Strip HTML tags after decoding escaped markup, then clean any remaining entities
  out = out
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

function extractTag(block, tag) {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(regex);
  return m ? decodeEntities(m[1]) : '';
}

function classifyLiveArticle(sectionId, title) {
  const t = title.toLowerCase();
  if (sectionId === 'games') {
    if (/(cricket|t20|odi|test|ipl|match|wicket|captain|football|soccer|fifa|nba|tennis|chess|badminton|kohli|rohit|iyer|gambhir|mandhana|bcci|goal|cup|olympic)/.test(t)) {
      return { category: 'sports', tag: 'Sports' };
    }
    return { category: 'gaming', tag: 'Gaming' };
  }
  if (sectionId === 'movies') {
    if (/(netflix|prime video|hotstar|jiohotstar|ott|stream|series|season|episode|web show|binge)/.test(t)) {
      return { category: 'ott', tag: 'OTT' };
    }
    if (/(telugu|tamil|malayalam|kannada|tollywood|kollywood|prabhas|allu|rajini|mohanlal|vijay|mahesh|jr ntr|ss rajamouli|dhanush)/.test(t)) {
      return { category: 'south', tag: 'South Cinema' };
    }
    if (/(bollywood|shah rukh|srk|salman|aamir|hrithik|ranbir|alia|deepika|yash raj|hindi|kapoor|mumbai)/.test(t)) {
      return { category: 'bollywood', tag: 'Bollywood' };
    }
    return { category: 'hollywood', tag: 'Hollywood' };
  }
  if (sectionId === 'markets') {
    if (/(sensex|nifty|bse|nse|stock|share|rally|fall|fii|dii|equity|sector|closing bell)/.test(t)) {
      return { category: 'equities', tag: 'Equities' };
    }
    return { category: 'trends', tag: 'Trends' };
  }
  if (sectionId === 'politics') {
    if (/(india|modi|parliament|congress|bjp|aap|delhi|punjab|state|election|poll|minister|court|opposition|chief minister|cm)/.test(t)) {
      return { column: 'Domestic Policy', tag: 'Domestic' };
    }
    return { column: 'Global Diplomacy', tag: 'Diplomacy' };
  }
  return { tag: sectionId === 'india' ? 'National' : sectionId.toUpperCase() };
}

function cleanRssSummary(rawDesc, title, source) {
  if (!rawDesc) {
    return `Latest live update reported by ${source || 'Global Wire'}. Open original coverage for full reporting and context.`;
  }
  let s = rawDesc
    .replace(/\b(Read more|Continue reading)\b.*$/i, '')
    .trim();
  const titlePrefix = title.slice(0, Math.min(title.length, 48)).toLowerCase();
  if (s.toLowerCase().includes(titlePrefix)) {
    // Google News RSS descriptions often repeat "Headline Source"; keep clean editorial fallback
    return `Reported live by ${source || 'Global Wire'}. Click through to read the full dispatch and latest developments.`;
  }
  if (source) {
    s = s.replace(new RegExp(`\\s*[-–|]?\\s*${source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i'), '').trim();
  }
  if (s.length < 28) {
    return `Reported live by ${source || 'Global Wire'}. Open original coverage for complete context.`;
  }
  return s.length > 220 ? `${s.slice(0, 217).trim()}…` : s;
}

function extractRawImage(block) {
  const m1 = block.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i);
  if (m1) return decodeEntities(m1[1]);
  const m2 = block.match(/<media:content[^>]+url=["']([^"']+)["']/i);
  if (m2) return decodeEntities(m2[1]);
  const m3 = block.match(/<enclosure[^>]+url=["']([^"']+)["']/i);
  if (m3) return decodeEntities(m3[1]);
  return '';
}

function parseRssItems(xml, sectionId, defaultSource = 'Live Wire', limit = 28) {
  const items = [];
  const itemRegex = /<item\b[\s\S]*?<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[0];
    const title = extractTag(block, 'title');
    const source = extractTag(block, 'source') || defaultSource;
    const link = extractTag(block, 'link');
    const pubDate = extractTag(block, 'pubDate');
    const rawDesc = extractTag(block, 'description');
    const encoded = extractTag(block, 'content:encoded');
    const img = extractRawImage(block);

    if (!title || title.length < 12) continue;

    const richText = encoded.length > rawDesc.length ? encoded : rawDesc;
    const fallbackSummary = richText.length >= 28 ? richText : `${title}. Reported by ${source}.`;
    const summary = fallbackSummary.length > 210 ? `${fallbackSummary.slice(0, 207).trim()}…` : fallbackSummary;

    const meta = classifyLiveArticle(sectionId, title);
    const parsedTime = new Date(pubDate).getTime();
    items.push({
      id: `${sectionId}-v2-${items.length}-${Date.now().toString(36)}`,
      title,
      summary,
      bodyPreview: richText.length > 1000 ? richText.slice(0, 1000) : richText,
      source,
      tag: meta.tag,
      ...(meta.category ? { category: meta.category } : {}),
      ...(meta.column ? { column: meta.column } : {}),
      ...(img && img.startsWith('http') ? { image: img } : {}),
      region: sectionId === 'india' ? 'India' : 'Global',
      time: formatRelativeTime(pubDate),
      publishedMs: Number.isNaN(parsedTime) ? 0 : parsedTime,
      url: link || '',
      isLive: true,
    });
  }
  return items;
}

function formatRelativeTime(dateStr) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'Today';
  const diffMin = Math.max(1, Math.round((Date.now() - d.getTime()) / 60000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function withCacheBust(url) {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}_cb=${Date.now()}`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
        ...(options.headers || {}),
      },
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function extractFullArticle(targetUrl) {
  if (!targetUrl || (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://'))) {
    return { ok: false, paragraphs: [] };
  }
  const res = await fetchWithTimeout(targetUrl, {}, 8500);
  if (!res.ok) return { ok: false, paragraphs: [] };
  const rawHtml = (await res.text()).slice(0, 700_000);

  const imgMatch =
    rawHtml.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
    rawHtml.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  const image = imgMatch ? decodeEntities(imgMatch[1]) : '';

  let cleaned = rawHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<header\b[\s\S]*?<\/header>/gi, ' ');

  const artMatch = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  if (artMatch && artMatch[1].length > 500) {
    cleaned = artMatch[1];
  }

  const skipWords = [
    'cookie', 'subscribe', 'subscription benefits', 'unlock these', 'sign in to',
    'log in', 'copyright', 'all rights reserved', 'follow us', 'whatsapp channel',
    'download the app', 'advertisement', 'terms of use', 'privacy policy',
  ];
  const paragraphs = [];
  const seen = new Set();
  const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let pm;
  while ((pm = pRegex.exec(cleaned)) !== null && paragraphs.length < 16) {
    const text = decodeEntities(pm[1]);
    if (text.length < 55) continue;
    const low = text.toLowerCase();
    if (skipWords.some((w) => low.includes(w))) continue;
    if (!seen.has(low)) {
      seen.add(low);
      paragraphs.push(text);
    }
  }
  return { ok: paragraphs.length > 0, paragraphs, image };
}

async function fetchSectionLive(sectionId) {
  const sources = SECTION_FEEDS[sectionId] || [];
  const results = await Promise.allSettled(
    sources.map(async (entry) => {
      const res = await fetchWithTimeout(withCacheBust(entry.url), {}, 6500);
      if (!res.ok) return [];
      const xml = await res.text();
      return parseRssItems(xml, sectionId, entry.source, 28);
    })
  );

  // Merge, deduplicate by normalized headline, and sort newest-first
  const seen = new Set();
  const merged = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) {
      const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 64);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }

  merged.sort((a, b) => (b.publishedMs || 0) - (a.publishedMs || 0));
  return merged.length >= 3 ? merged.slice(0, 56) : null;
}

async function fetchLiveFx() {
  try {
    const res = await fetchWithTimeout(withCacheBust('https://open.er-api.com/v6/latest/USD'), {}, 5000);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.rates?.INR) return null;
    const inr = data.rates.INR;
    return [
      { pair: 'USD / INR', label: 'US Dollar', rate: Number(inr.toFixed(2)), change: 0.12, flag: 'US' },
      { pair: 'EUR / INR', label: 'Euro', rate: Number((inr / data.rates.EUR).toFixed(2)), change: 0.21, flag: 'EU' },
      { pair: 'GBP / INR', label: 'British Pound', rate: Number((inr / data.rates.GBP).toFixed(2)), change: 0.18, flag: 'GB' },
      { pair: 'JPY / INR', label: 'Japanese Yen', rate: Number((inr / data.rates.JPY).toFixed(3)), change: -0.04, flag: 'JP' },
      { pair: 'AED / INR', label: 'UAE Dirham', rate: Number((inr / data.rates.AED).toFixed(2)), change: 0.11, flag: 'AE' },
      { pair: 'SGD / INR', label: 'Singapore Dollar', rate: Number((inr / data.rates.SGD).toFixed(2)), change: 0.08, flag: 'SG' },
    ];
  } catch {
    return null;
  }
}

function sliceBatch(pool, page = 0, pageSize = 8) {
  if (!pool || !pool.length) return [];
  if (pool.length <= pageSize) return pool;
  const totalPages = Math.ceil(pool.length / pageSize);
  const safePage = ((page % totalPages) + totalPages) % totalPages;
  const start = safePage * pageSize;
  const batch = pool.slice(start, start + pageSize);
  if (batch.length < pageSize) {
    return [...batch, ...pool.slice(0, pageSize - batch.length)];
  }
  return batch;
}

let cachedPoolPayload = null;
let cachedAt = 0;
const CACHE_TTL_MS = 60 * 1000;

async function buildNewsPayload(forceRefresh = false, onlySection = null, page = 0) {
  if (!forceRefresh && !onlySection && cachedPoolPayload && Date.now() - cachedAt < CACHE_TTL_MS) {
    return formatPagedResponse(cachedPoolPayload, page, true);
  }

  const base = cachedPoolPayload && onlySection ? structuredClone(cachedPoolPayload) : structuredClone(INITIAL_SNAPSHOT);
  const targets = onlySection && SECTION_FEEDS[onlySection] ? [onlySection] : Object.keys(SECTION_FEEDS);

  const [sectionResults, liveFx] = await Promise.all([
    Promise.all(targets.map(async (id) => [id, await fetchSectionLive(id)])),
    onlySection && onlySection !== 'bullion' ? Promise.resolve(null) : fetchLiveFx(),
  ]);

  let liveSections = 0;
  for (const [id, pool] of sectionResults) {
    if (pool && pool.length) {
      liveSections += 1;
      const target = base.sections[id];
      if (target) {
        const existingLeadImg = INITIAL_SNAPSHOT.sections[id]?.articles?.[0]?.image;
        target.pool = pool;
        target.leadImage = existingLeadImg || null;
        target.sourceMode = 'live';
      }
    }
  }

  if (liveFx && base.sections.bullion) {
    base.sections.bullion.currencies = liveFx;
    base.sections.bullion.fxLive = true;
  }

  base.updatedAt = new Date().toISOString();
  base.liveSections = Object.values(base.sections).filter((s) => s.sourceMode === 'live').length;
  base.totalSections = Object.keys(SECTION_FEEDS).length;
  base.mode = base.liveSections > 0 ? 'live' : 'snapshot';

  if (!onlySection || !cachedPoolPayload) {
    cachedPoolPayload = base;
    cachedAt = Date.now();
  }

  return formatPagedResponse(base, page, false);
}

function formatPagedResponse(source, page = 0, cached = false) {
  const out = structuredClone(source);
  const freshTicker = [];
  let totalPool = 0;

  for (const id of out.sectionOrder || Object.keys(out.sections)) {
    const sec = out.sections[id];
    if (!sec) continue;
    const pool = sec.pool || sec.articles || [];
    const pageSize = id === 'bullion' ? 4 : 8;
    const batch = sliceBatch(pool, page, pageSize);
    if (sec.leadImage && batch[0]) {
      batch[0] = { ...batch[0], image: sec.leadImage };
    }
    sec.articles = batch;
    sec.poolSize = pool.length;
    sec.page = pool.length > pageSize ? (page % Math.ceil(pool.length / pageSize)) + 1 : 1;
    sec.totalPages = Math.max(1, Math.ceil(pool.length / pageSize));
    sec.aiSummary = batch.slice(0, 3).map((a) => `${a.title} — ${a.source}`);
    totalPool += pool.length;
    if (batch[0]) {
      freshTicker.push({
        section: id,
        label: id === 'markets' ? 'SENSEX' : id === 'bullion' ? 'BULLION' : id === 'movies' ? 'CINEMA' : id.toUpperCase(),
        text: batch[0].title,
      });
    }
    delete sec.pool;
  }

  if (freshTicker.length >= 3) {
    out.ticker = freshTicker;
  }
  out.batchPage = page + 1;
  out.totalPoolSize = totalPool;
  out.cached = cached;
  return out;
}

async function generateAiBrief(sectionTitle, articles, apiKey) {
  const key = apiKey || process.env.GEMINI_API_KEY;
  const headlinesText = (articles || [])
    .slice(0, 7)
    .map((a, i) => `${i + 1}. ${a.title} (${a.source || 'Wire'})`)
    .join('\n');

  if (key) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(key)}`;
    const prompt = `You are an authoritative senior editor for a global news broadsheet. Summarize the following "${sectionTitle}" headlines into exactly 3 crisp, insightful, neutral bullet points (max 22 words each). Return plain JSON matching {"bullets": ["...", "...", "..."], "outlook": "one short 10-word takeaway"}.\n\nHeadlines:\n${headlinesText}`;

    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
        }),
      },
      12000
    );

    if (res.ok) {
      const json = await res.json();
      const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.bullets) && parsed.bullets.length) {
        return {
          engine: `Gemini (${GEMINI_MODEL})`,
          bullets: parsed.bullets.slice(0, 3),
          outlook: parsed.outlook || 'Fresh synthesis generated from live headlines.',
        };
      }
    }
  }

  // Extractive fallback brief (always succeeds cleanly)
  return {
    engine: 'Editorial Smart Digest',
    bullets: (articles || []).slice(0, 3).map((a) => {
      const clean = a.title.length > 108 ? `${a.title.slice(0, 105)}…` : a.title;
      return `${clean} — ${a.source || 'Wire'}`;
    }),
    outlook: `Synthesized from ${(articles || []).length} tracked stories. Connect a Gemini API key in AI Settings for live generative analysis.`,
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const VIDEO_FEEDS = [
  { source: 'BBC News', category: 'world', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC16niRr50-MSBwiO3YDb3RA' },
  { source: 'Al Jazeera', category: 'world', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCNye-wNBqNL5ZzHSJj3l8Bg' },
  { source: 'WION', category: 'india', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_gUM8rL-Lrg6O3adPW9K1g' },
  { source: 'NDTV', category: 'india', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCZFMm1mMw0F81Z37aaEzTUA' },
  { source: 'The Hindu', category: 'india', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC3njZ48-FDxLleBYaP0SZIg' },
  { source: 'IGN', category: 'games', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCKy1dAqELo0zrOtPkf0eTMw' },
];

async function fetchNewsVideos() {
  const results = await Promise.allSettled(
    VIDEO_FEEDS.map(async (cfg) => {
      const res = await fetchWithTimeout(withCacheBust(cfg.url), {}, 5000);
      if (!res.ok) return [];
      const xml = await res.text();
      const out = [];
      const entryRegex = /<entry\b[\s\S]*?<\/entry>/gi;
      let m;
      while ((m = entryRegex.exec(xml)) !== null && out.length < 4) {
        const block = m[0];
        const vid = extractTag(block, 'yt:videoId');
        const title = extractTag(block, 'title');
        const pub = extractTag(block, 'published');
        if (!vid || !title) continue;
        const pubMs = new Date(pub).getTime();
        out.push({
          id: vid,
          title,
          source: cfg.source,
          category: cfg.category,
          time: formatRelativeTime(pub),
          publishedMs: Number.isNaN(pubMs) ? 0 : pubMs,
          thumb: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
        });
      }
      return out;
    })
  );
  const merged = [];
  for (const r of results) if (r.status === 'fulfilled') merged.push(...r.value);
  merged.sort((a, b) => (b.publishedMs || 0) - (a.publishedMs || 0));
  return merged.slice(0, 16);
}

async function fetchLiveSearch(query) {
  const q = String(query || '').trim();
  if (!q) return { query: '', items: [], count: 0 };

  const searchUrls = [
    {
      label: 'Google News',
      url: withCacheBust(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`),
    },
    {
      label: 'Bing News',
      url: withCacheBust(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&cc=IN`),
    },
  ];

  const seen = new Set();
  const items = [];
  let sourceUsed = 'Google News';

  for (const src of searchUrls) {
    try {
      const res = await fetchWithTimeout(src.url, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          'Accept': 'application/rss+xml, application/xml, text/xml, */*;q=0.8',
        },
      }, 6000);
      if (!res.ok) continue;
      const xml = await res.text();
      const itemRegex = /<item\b[\s\S]*?<\/item>/gi;
      let m;
      let idx = 0;
      while ((m = itemRegex.exec(xml)) !== null && items.length < 22) {
        const block = m[0];
        let title = extractTag(block, 'title');
        let source = extractTag(block, 'source') || extractTag(block, 'news:source');
        const link = extractTag(block, 'link');
        const pubDate = extractTag(block, 'pubDate');
        const desc = extractTag(block, 'description');
        if (title.includes(' - ')) {
          const last = title.lastIndexOf(' - ');
          const suffix = title.slice(last + 3).trim();
          if (!source || suffix.toLowerCase() === source.toLowerCase() || suffix.length <= 40) {
            if (!source) source = suffix;
            title = title.slice(0, last).trim();
          }
        }
        if (!title || title.length < 10) continue;
        const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 56);
        if (seen.has(key)) continue;
        seen.add(key);
        const pubMs = new Date(pubDate).getTime();
        const isFresh = !Number.isNaN(pubMs) && Date.now() - pubMs <= 3 * 3600_000;
        const cleanDesc = desc && !desc.toLowerCase().includes(title.slice(0, 28).toLowerCase()) ? desc.slice(0, 200) : '';
        items.push({
          id: `gsearch-${idx++}-${Date.now().toString(36)}`,
          title,
          summary: cleanDesc || `Latest update matching "${q}" reported by ${source || src.label}. Curated live inside NewS.`,
          bodyPreview: cleanDesc || `${title}.\n\nLatest curated coverage matching "${q}" from ${source || src.label}. Published ${formatRelativeTime(pubDate)}.`,
          source: source || src.label,
          tag: isFresh ? 'BREAKING' : src.label.toUpperCase(),
          region: 'Live Search',
          time: formatRelativeTime(pubDate),
          publishedMs: Number.isNaN(pubMs) ? 0 : pubMs,
          url: link || '',
          isLive: true,
          isNew: isFresh,
        });
      }
      if (items.length >= 3) {
        sourceUsed = src.label;
        break;
      }
    } catch {
      // Try next provider
    }
  }

  items.sort((a, b) => (b.publishedMs || 0) - (a.publishedMs || 0));
  return { query: q, source: sourceUsed, items, count: items.length, updatedAt: new Date().toISOString() };
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (reqUrl.pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        aiConfigured: Boolean(process.env.GEMINI_API_KEY),
        model: GEMINI_MODEL,
        time: new Date().toISOString(),
      });
    }

    if (reqUrl.pathname === '/api/news' && req.method === 'GET') {
      const refresh = reqUrl.searchParams.get('refresh') === '1';
      const section = reqUrl.searchParams.get('section') || null;
      const page = Math.max(0, parseInt(reqUrl.searchParams.get('page') || '0', 10) || 0);
      const payload = await buildNewsPayload(refresh, section, page);
      return sendJson(res, 200, payload);
    }

    if (reqUrl.pathname === '/api/article' && req.method === 'GET') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      const article = await extractFullArticle(targetUrl);
      return sendJson(res, 200, article);
    }

    if (reqUrl.pathname === '/api/search' && req.method === 'GET') {
      const q = reqUrl.searchParams.get('q') || '';
      const result = await fetchLiveSearch(q);
      return sendJson(res, 200, result);
    }

    if (reqUrl.pathname === '/api/videos' && req.method === 'GET') {
      const videos = await fetchNewsVideos();
      return sendJson(res, 200, { videos });
    }

    if (reqUrl.pathname === '/api/ai-brief' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const brief = await generateAiBrief(body.sectionTitle || 'News', body.articles || [], body.apiKey);
      return sendJson(res, 200, brief);
    }

    // Serve static files from public/
    const safePath = path.normalize(reqUrl.pathname).replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(PUBLIC_DIR, safePath === '/' ? 'index.html' : safePath);

    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: 'Internal server error' });
  }
});

server.listen(PORT, () => {
  console.log(`\n  NewS — Global AI Edition running at http://localhost:${PORT}`);
  console.log(`  Live RSS feeds active • Gemini AI key: ${process.env.GEMINI_API_KEY ? 'configured' : 'not set (optional)'}\n`);
});
