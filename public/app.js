import { INITIAL_SNAPSHOT } from './data/snapshot.js';

const STORAGE_KEYS = {
  theme: 'news_theme',
  bookmarks: 'news_bookmarks',
  geminiKey: 'news_gemini_key',
  autoRefresh: 'news_auto_refresh_ms',
};

const state = {
  data: structuredClone(INITIAL_SNAPSHOT),
  mode: 'snapshot',
  lastUpdated: new Date(),
  filters: {
    games: 'all',
    markets: 'all',
    movies: 'all',
  },
  openBriefs: new Set(),
  aiBriefCache: {},
  bookmarks: loadJson(STORAGE_KEYS.bookmarks, []),
  activeArticle: null,
  autoRefreshTimer: null,
  bullionCalc: { grams: 10, karat: '24K', includeGst: true },
  fxCalc: { amount: 100, from: 'USD', to: 'INR' },
};

const $ = (id) => document.getElementById(id);

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('show'), 2800);
}

function formatINR(num) {
  return '₹' + Number(num).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

function formatTimeStamp(date = new Date()) {
  return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

function buildSparklineSvg(points = [], isDown = false) {
  if (!points.length) return '';
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(1, max - min);
  const w = 72;
  const h = 24;
  const coords = points.map((p, i) => {
    const x = (i / Math.max(1, points.length - 1)) * (w - 4) + 2;
    const y = h - 3 - ((p - min) / span) * (h - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const stroke = isDown ? 'var(--down)' : 'var(--up)';
  return `<svg class="sparkline" viewBox="0 0 ${w} ${h}" fill="none" aria-hidden="true">
    <polyline points="${coords.join(' ')}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

function updateBookmarkBadge() {
  const badge = $('bookmark-count');
  const count = state.bookmarks.length;
  badge.textContent = String(count);
  badge.hidden = count === 0;
}

function findArticleById(articleId) {
  for (const sec of Object.values(state.data.sections)) {
    const found = (sec.articles || []).find((a) => a.id === articleId);
    if (found) return { article: found, section: sec };
  }
  if (state.liveSearchMap?.[articleId]) {
    const a = state.liveSearchMap[articleId];
    return { article: a, section: { id: 'search', title: 'Live Search' } };
  }
  for (const [secId, pool] of Object.entries(state.livePools || {})) {
    const found = (pool || []).find((a) => a.id === articleId);
    if (found) return { article: found, section: state.data.sections[secId] || { id: secId, title: secId.toUpperCase() } };
  }
  const saved = (state.bookmarks || []).find((b) => b.id === articleId);
  if (saved) return { article: saved, section: { id: 'saved', title: saved.sectionTitle || 'Saved' } };
  return null;
}

function allArticlesFlat() {
  const out = [];
  const seen = new Set();
  for (const id of state.data.sectionOrder) {
    const sec = state.data.sections[id];
    if (!sec) continue;
    const pool = (state.livePools?.[id]?.length ? state.livePools[id] : sec.articles) || [];
    for (const a of pool) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      out.push({ article: a, section: sec });
    }
  }
  return out;
}

/* ============================================================================
   Live News Fetch (Server API -> Direct FX fallback -> Verified Snapshot)
   ============================================================================ */

function setSyncUI(mode, text) {
  const dot = $('sync-dot');
  const label = $('sync-text');
  dot.className = 'sync-dot' + (mode === 'live' ? ' live' : '');
  label.textContent = text;
}

function slicePoolBatch(pool = [], page = 0, pageSize = 8) {
  if (!pool.length) return [];
  if (pool.length <= pageSize) return [...pool];
  const totalPages = Math.ceil(pool.length / pageSize);
  const safePage = ((page % totalPages) + totalPages) % totalPages;
  const start = safePage * pageSize;
  const batch = pool.slice(start, start + pageSize);
  if (batch.length < pageSize) {
    return [...batch, ...pool.slice(0, pageSize - batch.length)];
  }
  return batch;
}

function applyNativeBatch(sectionId, pool, page) {
  const target = state.data.sections[sectionId];
  if (!target || !pool?.length) return false;
  const pageSize = sectionId === 'bullion' ? 4 : 8;
  const batch = slicePoolBatch(pool, page, pageSize).map((item) => ({ ...item }));
  const existingLeadImg = INITIAL_SNAPSHOT.sections[sectionId]?.articles?.[0]?.image;
  if (existingLeadImg && batch[0]) batch[0].image = existingLeadImg;
  target.articles = batch;
  target.sourceMode = 'live';
  target.poolSize = pool.length;
  target.page = pool.length > pageSize ? ((page % Math.ceil(pool.length / pageSize)) + 1) : 1;
  target.totalPages = Math.max(1, Math.ceil(pool.length / pageSize));
  target.aiSummary = batch.slice(0, 3).map((a) => `${a.title} — ${a.source}`);
  return true;
}

async function refreshNews({ section = null, silent = false } = {}) {
  const btn = $('btn-refresh-all');
  btn.classList.add('loading');
  if (section) {
    const island = document.getElementById(`section-${section}`);
    if (island) island.classList.add('refreshing');
  }

  // Advance batch page on every manual refresh so user always sees fresh headlines
  if (!state.pageBySection) state.pageBySection = {};
  if (!state.livePools) state.livePools = {};
  if (typeof state.globalPage !== 'number') state.globalPage = 0;

  let nextPage = 0;
  if (!silent) {
    if (section) {
      state.pageBySection[section] = (state.pageBySection[section] || 0) + 1;
      nextPage = state.pageBySection[section];
    } else {
      state.globalPage += 1;
      nextPage = state.globalPage;
      for (const id of state.data.sectionOrder) state.pageBySection[id] = nextPage;
    }
  } else {
    nextPage = section ? (state.pageBySection[section] || 0) : state.globalPage;
  }

  // INSTANT <100ms batch swap when live pool is already cached (while refreshing silently in background if on page cycle)
  if (!silent && section && state.livePools[section]?.length > 8) {
    applyNativeBatch(section, state.livePools[section], nextPage);
    delete state.aiBriefCache[section];
    renderTicker();
    renderAllIslands(section);
    const secObj = state.data.sections[section];
    showToast(`${secObj.title}: Batch ${secObj.page}/${secObj.totalPages} • ${secObj.poolSize} live stories`);
    btn.classList.remove('loading');
    const island = document.getElementById(`section-${section}`);
    if (island) island.classList.remove('refreshing');
    // Silently pull newest headlines in background only when looping back to page 1
    if (secObj.page !== 1) return;
  }

  // Native Android APK bridge: parallel 8-thread RSS + FX + Videos fetch!
  if (window.NewSAndroid && typeof window.NewSAndroid.refreshNews === 'function') {
    window.__onNativeNews = (payload) => {
      let upgraded = false;
      const freshTicker = [];
      if (payload?.sections) {
        for (const [secId, liveItems] of Object.entries(payload.sections)) {
          if (Array.isArray(liveItems) && liveItems.length) {
            state.livePools[secId] = liveItems;
            const secPage = section ? nextPage : (state.pageBySection[secId] || 0);
            if (applyNativeBatch(secId, liveItems, secPage)) {
              upgraded = true;
              const lead = state.data.sections[secId]?.articles?.[0];
              if (lead) {
                freshTicker.push({
                  section: secId,
                  label: secId === 'markets' ? 'SENSEX' : secId === 'bullion' ? 'BULLION' : secId === 'movies' ? 'CINEMA' : secId.toUpperCase(),
                  text: lead.title,
                });
              }
            }
          }
        }
      }
      if (freshTicker.length >= 3) {
        state.data.ticker = freshTicker;
      }
      if (Array.isArray(payload?.videos) && payload.videos.length) {
        state.data.videos = payload.videos;
      }
      if (Array.isArray(payload?.currencies) && state.data.sections.bullion) {
        state.data.sections.bullion.currencies = payload.currencies;
        state.data.sections.bullion.fxLive = true;
        upgraded = true;
      }
      if (section) delete state.aiBriefCache[section];
      else state.aiBriefCache = {};
      state.lastUpdated = new Date();
      renderTicker();
      renderAllIslands(section);
      if (upgraded) {
        const poolTotal = payload.totalPoolSize || Object.values(state.livePools).reduce((s, p) => s + p.length, 0);
        const targetSec = section ? state.data.sections[section] : state.data.sections.world;
        const pageStr = targetSec?.totalPages > 1 ? ` • Batch ${targetSec.page}/${targetSec.totalPages}` : '';
        const speedStr = payload.elapsedMs ? ` (${(payload.elapsedMs / 1000).toFixed(1)}s)` : '';
        setSyncUI('live', `Live${pageStr} • ${payload.updatedAt || formatTimeStamp(state.lastUpdated)}`);
        if (!silent) {
          showToast(
            section
              ? `${targetSec.title}: Batch ${targetSec.page}/${targetSec.totalPages} (${targetSec.poolSize} live)${speedStr}`
              : `Fresh news loaded${pageStr} • ${poolTotal} stories${speedStr}`
          );
        }
      } else {
        setSyncUI('snapshot', `Offline • ${formatTimeStamp(state.lastUpdated)}`);
        if (!silent) showToast(payload?.error ? `Refresh failed (${payload.error}) — showing saved edition` : 'Offline • check internet connection');
      }
      btn.classList.remove('loading');
      if (section) {
        const island = document.getElementById(`section-${section}`);
        if (island) island.classList.remove('refreshing');
      }
    };
    window.NewSAndroid.refreshNews(section || '');
    return;
  }

  let upgraded = false;
  let totalPool = 0;
  let usedPreviewFallback = false;
  try {
    const query = section
      ? `?refresh=1&section=${encodeURIComponent(section)}&page=${nextPage}`
      : `?refresh=1&page=${nextPage}`;
    const res = await fetch(`/api/news${query}`, { cache: 'no-store' });
    if (res.ok) {
      const payload = await res.json();
      if (section && payload.sections?.[section]) {
        state.data.sections[section] = payload.sections[section];
        totalPool = payload.sections[section].poolSize || 0;
        if (payload.sections[section].sourceMode === 'live') upgraded = true;
      } else if (payload.sections) {
        state.data = payload;
        state.mode = payload.mode;
        totalPool = payload.totalPoolSize || 0;
        upgraded = payload.mode === 'live';
      }
      state.lastUpdated = new Date();
    } else {
      usedPreviewFallback = true;
    }
  } catch {
    usedPreviewFallback = true;
    // Standalone HTML preview: rotate existing stories visibly so manual refresh responds immediately
    const targets = section ? [section] : state.data.sectionOrder;
    for (const id of targets) {
      const sec = state.data.sections[id];
      if (!sec?.articles?.length || sec.articles.length < 2) continue;
      const keepImg = sec.articles[0]?.image;
      const shifted = [...sec.articles.slice(1), sec.articles[0]].map((a) => ({ ...a }));
      if (keepImg && shifted[0]) shifted[0].image = keepImg;
      sec.articles = shifted;
    }
    // Also refresh live FX rates directly from CORS-open endpoint
    try {
      const fxRes = await fetch(`https://open.er-api.com/v6/latest/USD?_cb=${Date.now()}`, { cache: 'no-store' });
      if (fxRes.ok) {
        const fx = await fxRes.json();
        if (fx?.rates?.INR && state.data.sections.bullion) {
          const inr = fx.rates.INR;
          state.data.sections.bullion.currencies = [
            { pair: 'USD / INR', label: 'US Dollar', rate: Number(inr.toFixed(2)), change: 0.12, flag: 'US' },
            { pair: 'EUR / INR', label: 'Euro', rate: Number((inr / fx.rates.EUR).toFixed(2)), change: 0.21, flag: 'EU' },
            { pair: 'GBP / INR', label: 'British Pound', rate: Number((inr / fx.rates.GBP).toFixed(2)), change: 0.18, flag: 'GB' },
            { pair: 'JPY / INR', label: 'Japanese Yen', rate: Number((inr / fx.rates.JPY).toFixed(3)), change: -0.04, flag: 'JP' },
            { pair: 'AED / INR', label: 'UAE Dirham', rate: Number((inr / fx.rates.AED).toFixed(2)), change: 0.11, flag: 'AE' },
            { pair: 'SGD / INR', label: 'Singapore Dollar', rate: Number((inr / fx.rates.SGD).toFixed(2)), change: 0.08, flag: 'SG' },
          ];
          state.data.sections.bullion.fxLive = true;
        }
      }
    } catch {
      // Keep snapshot FX
    }
    state.lastUpdated = new Date();
  }

  // Clear stale AI brief cache for refreshed section(s)
  if (section) delete state.aiBriefCache[section];
  else state.aiBriefCache = {};

  renderTicker();
  renderAllIslands(section);

  if (upgraded) {
    const batchLabel = nextPage > 0 ? ` • Batch #${nextPage + 1}` : '';
    setSyncUI('live', `Live${batchLabel} • ${formatTimeStamp(state.lastUpdated)}`);
    if (!silent) {
      showToast(
        section
          ? `${state.data.sections[section]?.title}: fresh batch #${nextPage + 1} (${totalPool} live)`
          : `Fresh world headlines loaded • Batch #${nextPage + 1} (${totalPool} live stories)`
      );
    }
  } else if (usedPreviewFallback) {
    setSyncUI('snapshot', `Preview • ${formatTimeStamp(state.lastUpdated)}`);
    if (!silent) showToast('Preview rotated • Install the Android APK for live RSS news');
  } else {
    setSyncUI('snapshot', `Verified • ${formatTimeStamp(state.lastUpdated)}`);
    if (!silent) showToast('Updated view from verified Dec 25, 2026 edition');
  }

  btn.classList.remove('loading');
  if (section) {
    const island = document.getElementById(`section-${section}`);
    if (island) island.classList.remove('refreshing');
  }
}

/* ============================================================================
   AI Brief Generation (Server Gemini -> Direct Browser Gemini -> Smart Digest)
   ============================================================================ */

async function toggleAiBrief(sectionId) {
  if (state.openBriefs.has(sectionId)) {
    state.openBriefs.delete(sectionId);
    renderAllIslands();
    return;
  }

  state.openBriefs.add(sectionId);
  if (!state.aiBriefCache[sectionId]) {
    const sec = state.data.sections[sectionId];
    const userKey = localStorage.getItem(STORAGE_KEYS.geminiKey) || '';

    state.aiBriefCache[sectionId] = { loading: true };
    renderAllIslands();

    let result = null;
    try {
      const res = await fetch('/api/ai-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sectionTitle: sec.title,
          articles: sec.articles,
          apiKey: userKey,
        }),
      });
      if (res.ok) result = await res.json();
    } catch {
      // Fallback: try direct Gemini API if user provided key in static preview
      if (userKey) {
        try {
          const headlines = (sec.articles || []).slice(0, 6).map((a, i) => `${i + 1}. ${a.title}`).join('\n');
          const gRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(userKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: `Summarize these "${sec.title}" headlines into 3 crisp bullet points in JSON {"bullets":["..."],"outlook":"..."}.\n${headlines}` }] }],
                generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
              }),
            }
          );
          if (gRes.ok) {
            const gJson = await gRes.json();
            const parsed = JSON.parse(gJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
            if (Array.isArray(parsed.bullets)) {
              result = { engine: 'Gemini 2.5 Flash', bullets: parsed.bullets.slice(0, 3), outlook: parsed.outlook || '' };
            }
          }
        } catch {
          // Fall through to editorial digest
        }
      }
    }

    state.aiBriefCache[sectionId] = result || {
      engine: 'Editorial Smart Digest',
      bullets: sec.aiSummary || (sec.articles || []).slice(0, 3).map((a) => a.title),
      outlook: 'Add a Gemini API key in AI Settings to switch to live generative synthesis.',
    };
  }

  renderAllIslands();
}

/* ============================================================================
   Rendering Helpers
   ============================================================================ */

function renderTicker() {
  const track = $('ticker-track');
  const items = state.data.ticker || [];
  // Duplicate for seamless CSS infinite marquee
  const html = [...items, ...items].map((item) => `
    <span class="ticker-item" data-jump-section="${escapeHtml(item.section)}">
      <span class="ticker-cat">${escapeHtml(item.label)}</span>
      <span>${escapeHtml(item.text)}</span>
    </span>
  `).join('');
  track.innerHTML = html;
}

function renderAiBriefBox(sectionId) {
  if (!state.openBriefs.has(sectionId)) return '';
  const cached = state.aiBriefCache[sectionId];
  if (!cached || cached.loading) {
    return `<div class="ai-brief-box">
      <div class="ai-brief-label">Synthesizing AI Brief…</div>
    </div>`;
  }
  return `<div class="ai-brief-box">
    <div class="ai-brief-head">
      <span class="ai-brief-label">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>
        AI Quick Brief
      </span>
      <span class="ai-engine-tag">${escapeHtml(cached.engine)}</span>
    </div>
    <ul class="ai-brief-list">
      ${(cached.bullets || []).map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
    </ul>
    ${cached.outlook ? `<p class="ai-brief-outlook">${escapeHtml(cached.outlook)}</p>` : ''}
  </div>`;
}

function renderIslandHeader(sec, extraControlsHtml = '') {
  const isLive = sec.sourceMode === 'live';
  const aiOpen = state.openBriefs.has(sec.id);
  const badgeHtml = sec.statusBadge
    ? `<span class="mode-badge holiday">${escapeHtml(sec.statusBadge)}</span>`
    : isLive
      ? `<span class="mode-badge live">Live RSS</span>`
      : `<span class="mode-badge">Verified Dec 25</span>`;
  const pageBadge = sec.totalPages > 1
    ? `<span class="mode-badge">Batch ${sec.page || 1}/${sec.totalPages} • ${sec.poolSize} stories</span>`
    : '';

  return `<div class="island-header">
    <div class="island-heading-group">
      <div class="island-kicker-row">
        <span class="island-num">${escapeHtml(sec.number)}</span>
        ${badgeHtml}
        ${pageBadge}
      </div>
      <h2 class="island-title">${escapeHtml(sec.title)}</h2>
      <p class="island-subtitle">${escapeHtml(sec.subtitle)}</p>
    </div>
    <div class="island-controls">
      ${extraControlsHtml}
      <button class="island-btn ${aiOpen ? 'ai-active' : ''}" type="button" data-ai-toggle="${escapeHtml(sec.id)}">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>
        <span>${aiOpen ? 'Hide Brief' : 'AI Brief'}</span>
      </button>
      <button class="island-btn" type="button" data-section-refresh="${escapeHtml(sec.id)}" title="Load next fresh stories for ${escapeHtml(sec.title)}">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
        <span>${sec.totalPages > 1 ? 'Fresh Batch' : 'Refresh'}</span>
      </button>
    </div>
  </div>`;
}

function renderStoryCard(a, variant = 'compact') {
  const newBadge = a.isNew ? '<span class="new-pill">NEW</span>' : '';
  const kicker = `<div class="story-kicker">
    <span>${escapeHtml(a.tag || 'Dispatch')}</span>
    ${a.region ? `<span class="region">• ${escapeHtml(a.region)}</span>` : ''}
    ${newBadge}
  </div>`;
  const meta = `<div class="story-meta">
    <strong>${escapeHtml(a.source || 'Wire')}</strong>
    <span>•</span>
    <span>${escapeHtml(a.time || 'Today')}</span>
  </div>`;

  if (variant === 'lead') {
    return `<article class="story-clickable world-lead" data-article-id="${escapeHtml(a.id)}">
      ${a.image ? `<div class="hero-media"><img src="${escapeHtml(a.image)}" alt="${escapeHtml(a.title)}" loading="lazy"></div>` : ''}
      <div>
        ${kicker}
        <h3 class="lead-title">${escapeHtml(a.title)}</h3>
        <p class="story-summary">${escapeHtml(a.summary)}</p>
        ${meta}
      </div>
    </article>`;
  }

  return `<article class="story-clickable ${variant === 'side' ? 'side-story' : variant === 'wire' ? 'wire-card' : 'compact-item'}" data-article-id="${escapeHtml(a.id)}">
    ${kicker}
    <h3 class="item-title">${escapeHtml(a.title)}</h3>
    ${variant !== 'wire' ? `<p class="item-summary">${escapeHtml(a.summary)}</p>` : ''}
    ${meta}
  </article>`;
}

function renderVideosShelf() {
  const videos = state.data.videos || [];
  if (!videos.length) return '';
  return `<div class="videos-shelf">
    <div class="videos-head">
      <span class="videos-label">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
        Video News Desk — Watch In-App
      </span>
      <span class="story-meta">${videos.length} latest clips</span>
    </div>
    <div class="videos-track">
      ${videos.map((v) => `<div class="video-card" data-video-id="${escapeHtml(v.id)}" data-video-title="${escapeHtml(v.title)}" data-video-source="${escapeHtml(v.source)}" data-video-time="${escapeHtml(v.time || 'Today')}">
        <div class="video-thumb">
          <img src="${escapeHtml(v.thumb || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`)}" alt="${escapeHtml(v.title)}" loading="lazy">
          <div class="video-play-btn">
            <span class="video-play-circle">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            </span>
          </div>
        </div>
        <div class="video-card-body">
          <h4 class="video-card-title">${escapeHtml(v.title)}</h4>
          <div class="video-card-meta"><strong>${escapeHtml(v.source)}</strong> • ${escapeHtml(v.time || 'Today')}</div>
        </div>
      </div>`).join('')}
    </div>
  </div>`;
}

/* --- Individual Section Islands --- */

function renderWorldIsland(sec) {
  const [lead, s1, s2, ...rest] = sec.articles || [];
  return `<section class="island" id="section-world" data-section="world">
    ${renderIslandHeader(sec)}
    ${renderAiBriefBox('world')}
    <div class="world-grid">
      ${lead ? renderStoryCard(lead, 'lead') : ''}
      <div class="world-side">
        ${s1 ? renderStoryCard(s1, 'side') : ''}
        ${s2 ? renderStoryCard(s2, 'side') : ''}
      </div>
    </div>
    ${rest.length ? `<div class="wire-grid">${rest.slice(0, 4).map((a) => renderStoryCard(a, 'wire')).join('')}</div>` : ''}
    ${renderVideosShelf()}
  </section>`;
}

function renderPoliticsIsland(sec) {
  const all = sec.articles || [];
  const left = all.filter((a) => a.column === 'Global Diplomacy');
  const right = all.filter((a) => a.column !== 'Global Diplomacy');
  const colA = left.length ? left : all.slice(0, Math.ceil(all.length / 2));
  const colB = right.length && left.length ? right : all.slice(Math.ceil(all.length / 2));

  const watchHtml = (sec.watchDates || []).length
    ? `<div class="watch-strip">
        <span class="watch-label">Date Watch</span>
        ${sec.watchDates.map((w) => `<div class="watch-item"><strong>${escapeHtml(w.date)}</strong>${escapeHtml(w.label)}</div>`).join('')}
      </div>`
    : '';

  return `<section class="island" id="section-politics" data-section="politics">
    ${renderIslandHeader(sec)}
    ${renderAiBriefBox('politics')}
    <div class="politics-columns">
      <div class="politics-col">
        <h3 class="politics-col-title">Global Diplomacy &amp; Bilateral</h3>
        ${colA.map((a) => `<div class="politics-item">${renderStoryCard(a, 'compact')}</div>`).join('')}
      </div>
      <div class="politics-col">
        <h3 class="politics-col-title">Domestic Governance &amp; Policy</h3>
        ${colB.map((a) => `<div class="politics-item">${renderStoryCard(a, 'compact')}</div>`).join('')}
      </div>
    </div>
    ${watchHtml}
  </section>`;
}

function renderGamesIsland(sec) {
  const active = state.filters.games;
  const tabs = `<div class="filter-tabs" role="tablist" aria-label="Filter games and sports">
    <button class="filter-tab ${active === 'all' ? 'active' : ''}" type="button" data-filter-section="games" data-filter-val="all">All</button>
    <button class="filter-tab ${active === 'sports' ? 'active' : ''}" type="button" data-filter-section="games" data-filter-val="sports">Cricket &amp; Sports</button>
    <button class="filter-tab ${active === 'gaming' ? 'active' : ''}" type="button" data-filter-section="games" data-filter-val="gaming">Video Games</button>
  </div>`;

  const filtered = active === 'all' ? sec.articles : (sec.articles || []).filter((a) => a.category === active);
  const [lead, ...rest] = filtered.length ? filtered : sec.articles;

  const scoresHtml = (sec.scores || []).length
    ? `<div class="score-strip">
        ${sec.scores.map((s, idx) => `<div class="score-card interactive" data-match-idx="${idx}" role="button" tabindex="0" title="Tap for live commentary & full scorecard">
          <div class="score-top"><span>${escapeHtml(s.series)}</span><span class="score-status">${escapeHtml(s.status)}</span></div>
          <div class="score-row"><span>${escapeHtml(s.teamA)}</span><span>${escapeHtml(s.scoreA)}</span></div>
          <div class="score-row"><span>${escapeHtml(s.teamB)}</span><span>${escapeHtml(s.scoreB)}</span></div>
          <div class="score-note">${escapeHtml(s.note)} →</div>
        </div>`).join('')}
      </div>`
    : '';

  return `<section class="island" id="section-games" data-section="games">
    ${renderIslandHeader(sec, tabs)}
    ${renderAiBriefBox('games')}
    ${scoresHtml}
    <div class="games-layout">
      ${lead ? renderStoryCard(lead, 'lead') : ''}
      <div class="compact-list">
        ${rest.slice(0, 5).map((a) => renderStoryCard(a, 'compact')).join('')}
      </div>
    </div>
  </section>`;
}

function renderIndiaIsland(sec) {
  const [lead, ...rest] = sec.articles || [];
  return `<section class="island" id="section-india" data-section="india">
    ${renderIslandHeader(sec)}
    ${renderAiBriefBox('india')}
    ${lead ? `<div class="india-lead-row story-clickable" data-article-id="${escapeHtml(lead.id)}">
      ${lead.image ? `<div class="hero-media"><img src="${escapeHtml(lead.image)}" alt="${escapeHtml(lead.title)}" loading="lazy"></div>` : ''}
      <div>
        <div class="story-kicker"><span>${escapeHtml(lead.tag || 'India')}</span><span class="region">• ${escapeHtml(lead.region || 'National')}</span></div>
        <h3 class="lead-title">${escapeHtml(lead.title)}</h3>
        <p class="story-summary">${escapeHtml(lead.summary)}</p>
        <div class="story-meta"><strong>${escapeHtml(lead.source)}</strong><span>•</span><span>${escapeHtml(lead.time)}</span></div>
      </div>
    </div>` : ''}
    <div class="india-grid">
      ${rest.slice(0, 4).map((a) => renderStoryCard(a, 'compact')).join('')}
    </div>
    ${(sec.cities || []).length ? `<div class="cities-strip">
      ${sec.cities.map((c) => `<div class="city-chip"><strong>${escapeHtml(c.city)}</strong>${escapeHtml(c.note)}</div>`).join('')}
    </div>` : ''}
  </section>`;
}

function renderMarketsIsland(sec) {
  const active = state.filters.markets;
  const tabs = `<div class="filter-tabs" role="tablist" aria-label="Filter market stories">
    <button class="filter-tab ${active === 'all' ? 'active' : ''}" type="button" data-filter-section="markets" data-filter-val="all">All</button>
    <button class="filter-tab ${active === 'equities' ? 'active' : ''}" type="button" data-filter-section="markets" data-filter-val="equities">Equities</button>
    <button class="filter-tab ${active === 'trends' ? 'active' : ''}" type="button" data-filter-section="markets" data-filter-val="trends">Trends</button>
  </div>`;

  const indicesHtml = `<div class="indices-grid">
    ${(sec.indices || []).map((idx) => `<div class="index-card">
      <div class="index-name">${escapeHtml(idx.name)}</div>
      <div class="index-value">${escapeHtml(idx.value)}</div>
      <div class="index-bottom">
        <span class="delta-pill ${idx.down ? 'down' : 'up'}">${escapeHtml(idx.change)} (${escapeHtml(idx.pct)})</span>
        ${buildSparklineSvg(idx.spark, idx.down)}
      </div>
    </div>`).join('')}
  </div>`;

  const maxAbs = Math.max(...(sec.sectors || []).map((s) => Math.abs(s.pct)), 1);
  const sectorsHtml = `<div class="sector-list">
    ${(sec.sectors || []).map((s) => {
      const width = Math.max(4, (Math.abs(s.pct) / maxAbs) * 100);
      const isUp = s.pct >= 0;
      return `<div class="sector-row">
        <span>${escapeHtml(s.name)}</span>
        <div class="sector-bar-track"><div class="sector-bar-fill ${isUp ? 'up' : ''}" style="width:${width.toFixed(1)}%"></div></div>
        <span class="sector-pct" style="color:${isUp ? 'var(--up)' : 'var(--down)'}">${isUp ? '+' : ''}${s.pct.toFixed(2)}%</span>
      </div>`;
    }).join('')}
  </div>`;

  const flows = sec.flows;
  const flowsHtml = flows ? `<div class="flows-grid">
    <div class="flow-box">
      <div class="flow-label">${escapeHtml(flows.fii.label)}</div>
      <div class="flow-net ${flows.fii.negative ? 'down' : 'up'}">${escapeHtml(flows.fii.net)}</div>
      <div class="flow-sub">Buy ${escapeHtml(flows.fii.bought)} • Sell ${escapeHtml(flows.fii.sold)}</div>
    </div>
    <div class="flow-box">
      <div class="flow-label">${escapeHtml(flows.dii.label)}</div>
      <div class="flow-net ${flows.dii.negative ? 'down' : 'up'}">${escapeHtml(flows.dii.net)}</div>
      <div class="flow-sub">Buy ${escapeHtml(flows.dii.bought)} • Sell ${escapeHtml(flows.dii.sold)}</div>
    </div>
  </div>` : '';

  const filtered = active === 'all' ? sec.articles : (sec.articles || []).filter((a) => a.category === active);
  const list = filtered.length ? filtered : sec.articles;

  return `<section class="island" id="section-markets" data-section="markets">
    ${renderIslandHeader(sec, tabs)}
    ${renderAiBriefBox('markets')}
    ${indicesHtml}
    <div class="markets-split">
      <div>
        <h3 class="politics-col-title">Sectoral Move &amp; Institutional Flow</h3>
        ${sectorsHtml}
        ${flowsHtml}
      </div>
      <div>
        <h3 class="politics-col-title">Market Dispatches &amp; Trends</h3>
        <div class="compact-list">
          ${list.slice(0, 5).map((a) => renderStoryCard(a, 'compact')).join('')}
        </div>
      </div>
    </div>
  </section>`;
}

function getBullionPricePerGram(karat) {
  const metals = state.data.sections.bullion?.metals || [];
  const key = karat === '24K' ? 'Gold 24K' : karat === '22K' ? 'Gold 22K' : karat === '18K' ? 'Gold 18K' : 'Silver 999';
  const found = metals.find((m) => m.name.startsWith(key));
  return found?.rawPerGram || 12714;
}

function computeBullionOutput() {
  const { grams, karat, includeGst } = state.bullionCalc;
  const base = Math.max(0, Number(grams) || 0) * getBullionPricePerGram(karat);
  return includeGst ? base * 1.03 : base;
}

function getRateInInr(code) {
  if (code === 'INR') return 1;
  const list = state.data.sections.bullion?.currencies || [];
  const found = list.find((c) => c.pair.startsWith(code));
  return found?.rate || 1;
}

function computeFxOutput() {
  const { amount, from, to } = state.fxCalc;
  const val = Math.max(0, Number(amount) || 0);
  const inInr = val * getRateInInr(from);
  const out = inInr / getRateInInr(to);
  return out;
}

function renderBullionIsland(sec) {
  const metalsHtml = `<div class="metals-grid">
    ${(sec.metals || []).map((m) => `<div class="metal-card">
      <div class="metal-name">${escapeHtml(m.name)}</div>
      <div class="metal-price">${escapeHtml(m.price)}</div>
      <div class="metal-meta">
        <span>${escapeHtml(m.unit)}</span>
        <span style="color:${m.up ? 'var(--up)' : 'var(--down)'}; font-weight:600">${escapeHtml(m.change)}</span>
      </div>
    </div>`).join('')}
  </div>`;

  const fxBadge = sec.fxLive ? '<span class="mode-badge live">FX Live</span>' : '';
  const fxGrid = `<div class="fx-grid">
    ${(sec.currencies || []).map((c) => `<div class="fx-card">
      <div class="fx-pair">${escapeHtml(c.pair)}</div>
      <div class="fx-rate">₹${c.rate}</div>
      <div class="fx-sub ${c.change >= 0 ? 'up' : 'down'}">${c.change >= 0 ? '+' : ''}${c.change}% • ${escapeHtml(c.label)}</div>
    </div>`).join('')}
  </div>`;

  const currencyCodes = ['USD', 'EUR', 'GBP', 'JPY', 'AED', 'SGD', 'INR'];

  return `<section class="island" id="section-bullion" data-section="bullion">
    ${renderIslandHeader(sec, fxBadge)}
    ${renderAiBriefBox('bullion')}
    <div class="bullion-top">
      <div class="bullion-photo">
        <img src="${escapeHtml(sec.image || 'images/bullion_hero.jpg')}" alt="Gold bullion bar and fine silver coins on warm limestone" loading="lazy">
      </div>
      ${metalsHtml}
    </div>

    <div class="bullion-tools">
      <div class="tool-panel">
        <h3 class="tool-title">Quick Gold &amp; Silver Value Estimator</h3>
        <div class="calc-row">
          <input class="calc-input" id="calc-grams" type="number" min="0" step="0.5" value="${state.bullionCalc.grams}" aria-label="Weight in grams">
          <select class="calc-input" id="calc-karat" aria-label="Purity">
            <option value="24K" ${state.bullionCalc.karat === '24K' ? 'selected' : ''}>24K Gold</option>
            <option value="22K" ${state.bullionCalc.karat === '22K' ? 'selected' : ''}>22K Gold</option>
            <option value="18K" ${state.bullionCalc.karat === '18K' ? 'selected' : ''}>18K Gold</option>
            <option value="SILVER" ${state.bullionCalc.karat === 'SILVER' ? 'selected' : ''}>Silver 999</option>
          </select>
        </div>
        <div class="calc-output">
          <label class="gst-toggle">
            <input type="checkbox" id="calc-gst" ${state.bullionCalc.includeGst ? 'checked' : ''}>
            Include 3% GST
          </label>
          <span class="calc-value" id="calc-result">${formatINR(computeBullionOutput())}</span>
        </div>
      </div>

      <div class="tool-panel">
        <h3 class="tool-title">Major Currency Rates vs INR &amp; Converter</h3>
        ${fxGrid}
        <div class="calc-row" style="margin-bottom:0; align-items:center;">
          <input class="calc-input" id="fx-amount" type="number" min="0" step="1" value="${state.fxCalc.amount}" aria-label="Currency amount">
          <select class="calc-input" id="fx-from" aria-label="From currency">
            ${currencyCodes.map((c) => `<option value="${c}" ${state.fxCalc.from === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
          <span style="font-weight:700; color:var(--ink-muted)">→</span>
          <select class="calc-input" id="fx-to" aria-label="To currency">
            ${currencyCodes.map((c) => `<option value="${c}" ${state.fxCalc.to === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
          <span class="calc-value" id="fx-result" style="font-size:1.15rem; min-width:110px; text-align:right;">
            ${state.fxCalc.to === 'INR' ? formatINR(computeFxOutput()) : computeFxOutput().toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' ' + state.fxCalc.to}
          </span>
        </div>
      </div>
    </div>

    ${(sec.articles || []).length ? `<div class="bullion-articles">
      ${sec.articles.slice(0, 2).map((a) => renderStoryCard(a, 'compact')).join('')}
    </div>` : ''}
  </section>`;
}

function renderMoviesIsland(sec) {
  const active = state.filters.movies;
  const tabs = `<div class="filter-tabs" role="tablist" aria-label="Filter entertainment stories">
    <button class="filter-tab ${active === 'all' ? 'active' : ''}" type="button" data-filter-section="movies" data-filter-val="all">All</button>
    <button class="filter-tab ${active === 'hollywood' ? 'active' : ''}" type="button" data-filter-section="movies" data-filter-val="hollywood">Hollywood</button>
    <button class="filter-tab ${active === 'bollywood' ? 'active' : ''}" type="button" data-filter-section="movies" data-filter-val="bollywood">Bollywood</button>
    <button class="filter-tab ${active === 'south' ? 'active' : ''}" type="button" data-filter-section="movies" data-filter-val="south">South</button>
    <button class="filter-tab ${active === 'ott' ? 'active' : ''}" type="button" data-filter-section="movies" data-filter-val="ott">OTT</button>
  </div>`;

  const boHtml = (sec.boxOffice || []).length
    ? `<div class="boxoffice-strip">
        ${sec.boxOffice.map((b) => `<div class="bo-card">
          <div>
            <div class="bo-ind">${escapeHtml(b.industry)}</div>
            <div class="bo-title">${escapeHtml(b.title)}</div>
          </div>
          <div>
            <div class="bo-metric">${escapeHtml(b.metric)}</div>
            <div class="bo-sub">${escapeHtml(b.sub)}</div>
          </div>
        </div>`).join('')}
      </div>`
    : '';

  const filtered = active === 'all' ? sec.articles : (sec.articles || []).filter((a) => a.category === active);
  const [lead, ...rest] = filtered.length ? filtered : sec.articles;

  return `<section class="island" id="section-movies" data-section="movies">
    ${renderIslandHeader(sec, tabs)}
    ${renderAiBriefBox('movies')}
    ${boHtml}
    <div class="movies-layout">
      ${lead ? renderStoryCard(lead, 'lead') : ''}
      <div class="compact-list">
        ${rest.slice(0, 5).map((a) => renderStoryCard(a, 'compact')).join('')}
      </div>
    </div>
  </section>`;
}

function renderAllIslands(flashSection = null) {
  const root = $('islands-root');
  const html = state.data.sectionOrder.map((id) => {
    const sec = state.data.sections[id];
    if (!sec) return '';
    switch (id) {
      case 'world': return renderWorldIsland(sec);
      case 'politics': return renderPoliticsIsland(sec);
      case 'games': return renderGamesIsland(sec);
      case 'india': return renderIndiaIsland(sec);
      case 'markets': return renderMarketsIsland(sec);
      case 'bullion': return renderBullionIsland(sec);
      case 'movies': return renderMoviesIsland(sec);
      default: return '';
    }
  }).join('');
  root.innerHTML = html;
  if (flashSection) {
    const el = document.getElementById(`section-${flashSection}`);
    if (el) el.classList.add('flash-in');
  } else {
    document.querySelectorAll('.island').forEach((el) => el.classList.add('flash-in'));
  }
  bindDynamicCalculators();
  observeSections();
}

/* ============================================================================
   Interactive Calculators, Reader, Search & Bookmarks
   ============================================================================ */

function bindDynamicCalculators() {
  const grams = $('calc-grams');
  const karat = $('calc-karat');
  const gst = $('calc-gst');
  const calcRes = $('calc-result');
  if (grams && karat && gst && calcRes) {
    const update = () => {
      state.bullionCalc = { grams: grams.value, karat: karat.value, includeGst: gst.checked };
      calcRes.textContent = formatINR(computeBullionOutput());
    };
    grams.addEventListener('input', update);
    karat.addEventListener('change', update);
    gst.addEventListener('change', update);
  }

  const fxAmt = $('fx-amount');
  const fxFrom = $('fx-from');
  const fxTo = $('fx-to');
  const fxRes = $('fx-result');
  if (fxAmt && fxFrom && fxTo && fxRes) {
    const updateFx = () => {
      state.fxCalc = { amount: fxAmt.value, from: fxFrom.value, to: fxTo.value };
      const out = computeFxOutput();
      fxRes.textContent = fxTo.value === 'INR'
        ? formatINR(out)
        : `${out.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${fxTo.value}`;
    };
    fxAmt.addEventListener('input', updateFx);
    fxFrom.addEventListener('change', updateFx);
    fxTo.addEventListener('change', updateFx);
  }
}

function getNextArticleId(currentId) {
  const flat = allArticlesFlat();
  const idx = flat.findIndex((x) => x.article.id === currentId);
  if (idx < 0 || !flat.length) return null;
  return flat[(idx + 1) % flat.length].article.id;
}

function renderReaderParagraphs(paragraphs = [], fallbackText = '') {
  if (paragraphs && paragraphs.length) {
    return paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
  }
  const chunks = String(fallbackText || '')
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .reduce((acc, sent) => {
      const last = acc[acc.length - 1];
      if (!last || last.length > 260) acc.push(sent);
      else acc[acc.length - 1] = `${last} ${sent}`;
      return acc;
    }, []);
  return chunks.filter(Boolean).map((p) => `<p>${escapeHtml(p)}</p>`).join('');
}

function applyReaderFontSize(px) {
  const clamped = Math.min(24, Math.max(14, px));
  state.readerFontPx = clamped;
  localStorage.setItem('news_reader_font_px', String(clamped));
  document.documentElement.style.setProperty('--reader-font-size', `${clamped}px`);
}

function finishReaderLoad(articleId, payload) {
  if (!state.activeArticle || state.activeArticle.id !== articleId) return;
  const statusEl = $('reader-status');
  const bodyEl = $('reader-article-body');
  const shimmerEl = $('reader-shimmer');
  if (shimmerEl) shimmerEl.remove();

  const paras = Array.isArray(payload?.paragraphs) ? payload.paragraphs : [];
  if (paras.length) {
    state.articleCache = state.articleCache || {};
    state.articleCache[articleId] = { paragraphs: paras, image: payload.image || '' };
    state.activeArticle.fullText = paras.join('\n\n');
    if (bodyEl) bodyEl.innerHTML = renderReaderParagraphs(paras);
    if (statusEl) {
      statusEl.className = 'reader-status-bar';
      statusEl.textContent = `Full article loaded in-app • ${paras.length} paragraphs`;
    }
    const imgEl = $('reader-hero-img');
    if (payload.image && payload.image.startsWith('http') && imgEl && !imgEl.dataset.upgraded) {
      imgEl.src = payload.image;
      imgEl.dataset.upgraded = '1';
    }
  } else if (statusEl) {
    statusEl.className = 'reader-status-bar';
    statusEl.textContent = 'Complete in-app summary & key points';
  }
}

async function openReader(articleId) {
  const hit = findArticleById(articleId);
  if (!hit) return;
  const { article, section } = hit;
  state.activeArticle = { ...article, sectionTitle: section.title };
  state.articleCache = state.articleCache || {};

  const savedPx = Number(localStorage.getItem('news_reader_font_px')) || 17;
  applyReaderFontSize(savedPx);

  $('reader-kicker').textContent = `${section.title.toUpperCase()} • ${article.tag || 'DISPATCH'}`;
  const isSaved = state.bookmarks.some((b) => b.id === article.id);
  $('reader-bookmark-btn').style.color = isSaved ? 'var(--accent)' : '';

  const nextId = getNextArticleId(article.id);
  const initialText = article.bodyPreview || article.summary || '';
  const cached = state.articleCache[article.id];
  const needsFetch = !cached && article.url && (article.url.startsWith('http://') || article.url.startsWith('https://'));

  $('reader-body').innerHTML = `
    ${article.image ? `<img class="reader-image" id="reader-hero-img" src="${escapeHtml(article.image)}" alt="${escapeHtml(article.title)}">` : ''}
    <h2 class="reader-title" id="reader-title">${escapeHtml(article.title)}</h2>
    <div class="reader-meta"><strong>${escapeHtml(article.source || 'Wire')}</strong> • ${escapeHtml(article.time || 'Today')}${article.region ? ` • ${escapeHtml(article.region)}` : ''}</div>
    <div class="reader-status-bar ${needsFetch ? 'loading' : ''}" id="reader-status">
      ${cached ? `Full article loaded in-app • ${cached.paragraphs.length} paragraphs` : needsFetch ? 'Loading full news inside NewS…' : 'Complete in-app dispatch'}
    </div>
    ${article.takeaway ? `<div class="takeaway-box"><strong>Editorial Quick Take</strong><span>${escapeHtml(article.takeaway)}</span></div>` : ''}
    <div class="reader-article-body" id="reader-article-body">
      ${cached ? renderReaderParagraphs(cached.paragraphs) : renderReaderParagraphs([], initialText)}
    </div>
    ${needsFetch ? `<div class="shimmer-stack" id="reader-shimmer" aria-hidden="true">
      <div class="shimmer-line"></div>
      <div class="shimmer-line"></div>
      <div class="shimmer-line short"></div>
    </div>` : ''}
    <div class="reader-end-actions">
      <button class="ghost-btn" type="button" id="reader-back-inline">← Back to Feed</button>
      ${nextId ? `<button class="primary-btn" type="button" data-reader-next="${escapeHtml(nextId)}">Next Story →</button>` : ''}
    </div>
    <p class="inapp-note">Reading directly inside NewS • No external links or browser redirects.</p>
  `;
  const drawerBody = $('reader-body');
  drawerBody.scrollTop = 0;
  $('reader-overlay').hidden = false;

  const backInline = $('reader-back-inline');
  if (backInline) backInline.addEventListener('click', () => ($('reader-overlay').hidden = true));

  if (!needsFetch) return;

  // 1) Native Android APK full-article extractor (no CORS, stays 100% in-app)
  if (window.NewSAndroid && typeof window.NewSAndroid.fetchFullArticle === 'function') {
    window.__onNativeArticle = (payload) => finishReaderLoad(payload?.articleId, payload);
    window.NewSAndroid.fetchFullArticle(article.id, article.url);
    return;
  }

  // 2) Node.js server full-article extractor
  try {
    const res = await fetch(`/api/article?url=${encodeURIComponent(article.url)}`, { cache: 'no-store' });
    if (res.ok) {
      const payload = await res.json();
      finishReaderLoad(article.id, payload);
      return;
    }
  } catch {}
  finishReaderLoad(article.id, { ok: false, paragraphs: [] });
}

function toggleBookmarkCurrent() {
  if (!state.activeArticle) return;
  const idx = state.bookmarks.findIndex((b) => b.id === state.activeArticle.id);
  if (idx >= 0) {
    state.bookmarks.splice(idx, 1);
    $('reader-bookmark-btn').style.color = '';
    showToast('Removed from saved reading list');
  } else {
    state.bookmarks.unshift(state.activeArticle);
    $('reader-bookmark-btn').style.color = 'var(--accent)';
    showToast('Saved to reading list');
  }
  localStorage.setItem(STORAGE_KEYS.bookmarks, JSON.stringify(state.bookmarks));
  updateBookmarkBadge();
}

function openBookmarks() {
  const body = $('bookmarks-body');
  if (!state.bookmarks.length) {
    body.innerHTML = `<p style="color:var(--ink-muted)">No saved stories yet. Tap any headline and hit the bookmark icon to keep it here.</p>`;
  } else {
    body.innerHTML = `<div class="compact-list">${state.bookmarks.map((b) => `
      <div class="compact-item story-clickable" data-saved-id="${escapeHtml(b.id)}">
        <div class="story-kicker"><span>${escapeHtml(b.sectionTitle || 'Saved')}</span></div>
        <h3 class="item-title">${escapeHtml(b.title)}</h3>
        <div class="story-meta"><strong>${escapeHtml(b.source || 'Wire')}</strong> • ${escapeHtml(b.time || '')}</div>
      </div>`).join('')}</div>`;
  }
  $('bookmarks-overlay').hidden = false;
}

function renderSearchList(items, query = '', metaLabel = '') {
  const container = $('search-results');
  if (!items.length) {
    container.innerHTML = `<p style="padding:14px; color:var(--ink-muted)">No live stories found for "${escapeHtml(query)}". Try another topic or tap a trending chip above.</p>`;
    return;
  }
  const curateBanner = query
    ? `<div class="search-curate-box">
        <strong>Curated Live Briefing • ${escapeHtml(metaLabel || `${items.length} stories`)}</strong>
        Top stories for <em>"${escapeHtml(query)}"</em> sorted newest-first: ${items.slice(0, 2).map((x) => escapeHtml(x.title)).join(' · ')}
      </div>`
    : '';

  container.innerHTML = curateBanner + items.map((article) => {
    const newBadge = article.isNew ? ' <span class="new-pill">NEW</span>' : '';
    const secLabel = article.sectionTitle || article.tag || 'LIVE';
    return `<div class="search-hit" data-search-id="${escapeHtml(article.id)}">
      <div class="story-kicker"><span>${escapeHtml(secLabel)}</span><span class="region">• ${escapeHtml(article.source || 'Wire')} • ${escapeHtml(article.time || 'Today')}</span>${newBadge}</div>
      <div style="font-family:var(--font-serif); font-size:1.05rem; font-weight:600;">${escapeHtml(article.title)}</div>
    </div>`;
  }).join('');
}

function renderSearchResults(q = '') {
  const term = q.trim().toLowerCase();
  const hits = allArticlesFlat()
    .filter(({ article, section }) => {
      if (!term) return true;
      return `${article.title} ${article.summary} ${article.source} ${article.tag} ${section.title}`
        .toLowerCase()
        .includes(term);
    })
    .slice(0, 18)
    .map(({ article, section }) => ({ ...article, sectionTitle: section.title }));
  renderSearchList(hits, q.trim(), `${hits.length} loaded matches`);
}

let searchSeq = 0;
async function runLiveSearch(query) {
  const q = String(query || '').trim();
  if (!q) {
    renderSearchResults('');
    return;
  }
  const mySeq = ++searchSeq;
  state.liveSearchMap = state.liveSearchMap || {};

  // Show instant local matches immediately + live Google search shimmer
  const localHits = allArticlesFlat()
    .filter(({ article, section }) => `${article.title} ${article.summary} ${article.source} ${section.title}`.toLowerCase().includes(q.toLowerCase()))
    .slice(0, 8)
    .map(({ article, section }) => ({ ...article, sectionTitle: section.title }));

  $('search-results').innerHTML = `<div class="reader-status-bar loading" style="padding:8px 12px 4px">Searching Google News live for "${escapeHtml(q)}"…</div>` +
    localHits.map((a) => `<div class="search-hit" data-search-id="${escapeHtml(a.id)}">
      <div class="story-kicker"><span>${escapeHtml(a.sectionTitle)}</span><span class="region">• ${escapeHtml(a.source)}</span></div>
      <div style="font-family:var(--font-serif); font-size:1.02rem; font-weight:600;">${escapeHtml(a.title)}</div>
    </div>`).join('');

  const handleResults = (items, sourceTag) => {
    if (mySeq !== searchSeq) return;
    if (Array.isArray(items) && items.length) {
      for (const it of items) state.liveSearchMap[it.id] = it;
      renderSearchList(items, q, `${items.length} live from ${sourceTag}`);
    } else if (localHits.length) {
      renderSearchList(localHits, q, `${localHits.length} local matches`);
    } else {
      renderSearchList([], q);
    }
  };

  // 1) Native Android APK live Google News search bridge
  if (window.NewSAndroid && typeof window.NewSAndroid.searchNews === 'function') {
    window.__onNativeSearch = (payload) => {
      if (payload?.query && payload.query.trim().toLowerCase() !== q.toLowerCase()) return;
      handleResults(payload?.items || [], 'Google News');
    };
    window.NewSAndroid.searchNews(q);
    return;
  }

  // 2) Node.js server live Google News search
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      handleResults(data.items || [], 'Google News');
      return;
    }
  } catch {}
  handleResults([], 'Local');
}

function ballBadgeClass(badge) {
  if (badge === 'W') return 'W';
  if (badge === '6') return 'six';
  if (badge === '4') return 'four';
  return '';
}

function renderMatchTabContent(match, tab) {
  if (tab === 'scorecard') {
    if (!match.innings || !match.innings.length) {
      return `<div class="takeaway-box"><strong>Match Preview</strong><span>Full innings scorecard updates automatically once play begins. ${escapeHtml(match.toss || '')}</span></div>`;
    }
    return match.innings.map((inn) => `
      <h3 class="politics-col-title" style="margin-top:8px">${escapeHtml(inn.title)}</h3>
      <div class="sc-table-wrap">
        <table class="sc-table">
          <thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
          <tbody>
            ${inn.batting.map((row) => `<tr>
              <td><strong>${escapeHtml(row[0])}</strong><span class="sc-dismissal">${escapeHtml(row[1])}</span></td>
              <td><strong>${escapeHtml(row[2])}</strong></td>
              <td>${escapeHtml(row[3])}</td>
              <td>${escapeHtml(row[4])}</td>
              <td>${escapeHtml(row[5])}</td>
              <td>${escapeHtml(row[6])}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="sc-fow"><strong>Fall of Wickets:</strong> ${escapeHtml(inn.fow)}</div>
      <div class="sc-table-wrap">
        <table class="sc-table">
          <thead><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr></thead>
          <tbody>
            ${inn.bowling.map((row) => `<tr>
              <td><strong>${escapeHtml(row[0])}</strong></td>
              <td>${escapeHtml(row[1])}</td>
              <td>${escapeHtml(row[2])}</td>
              <td>${escapeHtml(row[3])}</td>
              <td><strong>${escapeHtml(row[4])}</strong></td>
              <td>${escapeHtml(row[5])}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    `).join('');
  }

  if (tab === 'info') {
    const miles = (match.milestones || []).map((m) => `<li>${escapeHtml(m)}</li>`).join('');
    const squads = (match.squads || []).map((s) => `<div class="takeaway-box"><strong>${escapeHtml(s.team)}</strong><span>${escapeHtml(s.players)}</span></div>`).join('');
    return `
      <div class="sc-fow"><strong>Venue:</strong> ${escapeHtml(match.venue || 'TBA')}<br><strong>Toss / Timing:</strong> ${escapeHtml(match.toss || 'TBA')}</div>
      ${match.potm ? `<div class="takeaway-box"><strong>Star Performer / Spotlight</strong><span>${escapeHtml(match.potm)}</span></div>` : ''}
      ${miles ? `<h3 class="politics-col-title">Key Milestones &amp; Highlights</h3><ul class="ai-brief-list" style="margin-bottom:18px">${miles}</ul>` : ''}
      ${squads}
    `;
  }

  // Default: Live Commentary
  const comm = match.commentary || [];
  return `<div class="comm-list">
    ${comm.map((c) => `<div class="comm-row">
      <span class="comm-over">${escapeHtml(c.over)}</span>
      <span class="ball-badge ${ballBadgeClass(c.badge)}">${escapeHtml(c.badge)}</span>
      <span>${escapeHtml(c.text)}</span>
    </div>`).join('')}
  </div>`;
}

function openMatchDrawer(matchIdx, activeTab = 'commentary') {
  const scores = state.data.sections.games?.scores || [];
  const match = scores[matchIdx];
  if (!match) return;
  state.activeMatchIdx = matchIdx;
  $('match-drawer-kicker').textContent = `${match.series.toUpperCase()} • ${match.status}`;
  $('match-drawer-body').innerHTML = `
    <div class="match-hero-box">
      <div class="match-score-line"><span>${escapeHtml(match.teamA)}</span><span>${escapeHtml(match.scoreA)}</span></div>
      <div class="match-score-line"><span>${escapeHtml(match.teamB)}</span><span>${escapeHtml(match.scoreB)}</span></div>
      <div class="story-meta" style="margin-top:8px">${escapeHtml(match.venue || '')}</div>
      ${match.potm ? `<div style="margin-top:8px; font-size:0.8rem; color:var(--accent); font-weight:600">${escapeHtml(match.potm)}</div>` : ''}
    </div>
    <div class="match-tabs">
      <button class="match-tab ${activeTab === 'commentary' ? 'active' : ''}" type="button" data-match-tab="commentary">Commentary</button>
      <button class="match-tab ${activeTab === 'scorecard' ? 'active' : ''}" type="button" data-match-tab="scorecard">Scorecard</button>
      <button class="match-tab ${activeTab === 'info' ? 'active' : ''}" type="button" data-match-tab="info">Info &amp; XIs</button>
    </div>
    <div id="match-tab-content">${renderMatchTabContent(match, activeTab)}</div>
  `;
  $('match-overlay').hidden = false;
}

function openVideoModal(videoId, title, source, time) {
  if (!videoId) return;
  $('video-modal-source').textContent = `${(source || 'NEWS VIDEO').toUpperCase()} • PLAYING IN-APP`;
  $('video-modal-title').textContent = title || 'News Video Briefing';
  $('video-modal-time').textContent = time || 'Latest';
  $('video-iframe').src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&rel=0`;
  $('video-overlay').hidden = false;
}

function closeVideoModal() {
  $('video-iframe').src = 'about:blank';
  $('video-overlay').hidden = true;
}

// Horizontal-only pill sync so vertical mobile touch scrolling is NEVER hijacked or stuck!
let sectionObserver = null;
function observeSections() {
  if (sectionObserver) sectionObserver.disconnect();
  const navPills = document.querySelectorAll('.nav-pill');
  const track = $('section-nav-track');
  let lastActive = null;

  sectionObserver = new IntersectionObserver(
    (entries) => {
      let best = null;
      for (const entry of entries) {
        if (entry.isIntersecting && (!best || entry.intersectionRatio > best.intersectionRatio)) {
          best = entry;
        }
      }
      if (!best) return;
      const id = best.target.dataset.section;
      if (id === lastActive) return;
      lastActive = id;
      navPills.forEach((pill) => {
        const active = pill.dataset.target === id;
        pill.classList.toggle('active', active);
        if (active && track) {
          const left = pill.offsetLeft - track.clientWidth / 2 + pill.clientWidth / 2;
          track.scrollTo({ left: Math.max(0, left), behavior: 'auto' });
        }
      });
    },
    { rootMargin: '-120px 0px -45% 0px', threshold: [0.05, 0.25] }
  );
  document.querySelectorAll('.island[data-section]').forEach((el) => sectionObserver.observe(el));
}

function applyAutoRefresh(ms) {
  if (state.autoRefreshTimer) clearInterval(state.autoRefreshTimer);
  const val = Number(ms) || 0;
  if (val >= 60000) {
    state.autoRefreshTimer = setInterval(() => refreshNews({ silent: true }), val);
  }
}

/* ============================================================================
   Event Delegation & Bootstrap
   ============================================================================ */

function syncNativeTheme(theme) {
  if (window.NewSAndroid && typeof window.NewSAndroid.setTheme === 'function') {
    try { window.NewSAndroid.setTheme(theme); } catch {}
  }
}

function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.theme) || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  syncNativeTheme(saved);
}

function init() {
  initTheme();
  updateBookmarkBadge();
  $('edition-date').textContent = state.data.editionLabel || 'Friday, December 25, 2026';
  renderTicker();
  renderAllIslands();

  // Attempt seamless background live upgrade on load
  refreshNews({ silent: true });

  // Restore auto-refresh preference
  const savedInterval = localStorage.getItem(STORAGE_KEYS.autoRefresh) || '0';
  $('auto-refresh-select').value = savedInterval;
  applyAutoRefresh(savedInterval);

  // Header Controls
  $('btn-refresh-all').addEventListener('click', () => refreshNews());
  $('btn-theme').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_KEYS.theme, next);
    syncNativeTheme(next);
  });

  $('btn-search').addEventListener('click', () => {
    $('search-overlay').hidden = false;
    renderSearchResults($('search-input').value || '');
    setTimeout(() => $('search-input').focus(), 40);
  });
  $('search-close-btn').addEventListener('click', () => ($('search-overlay').hidden = true));
  $('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runLiveSearch($('search-input').value);
  });
  let searchDebounce = null;
  $('search-input').addEventListener('input', (e) => {
    const val = e.target.value;
    renderSearchResults(val);
    clearTimeout(searchDebounce);
    if (val.trim().length >= 3) {
      searchDebounce = setTimeout(() => runLiveSearch(val), 480);
    }
  });

  $('match-close-btn').addEventListener('click', () => ($('match-overlay').hidden = true));
  $('video-close-btn').addEventListener('click', closeVideoModal);

  // Also load fresh YouTube news videos in web server mode on startup
  if (!window.NewSAndroid) {
    fetch('/api/videos', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.videos) && d.videos.length) {
          state.data.videos = d.videos;
          renderAllIslands('world');
        }
      })
      .catch(() => {});
  }

  $('btn-bookmarks').addEventListener('click', openBookmarks);
  $('bookmarks-close-btn').addEventListener('click', () => ($('bookmarks-overlay').hidden = true));

  $('reader-close-btn').addEventListener('click', () => ($('reader-overlay').hidden = true));
  $('reader-font-dec').addEventListener('click', () => applyReaderFontSize((state.readerFontPx || 17) - 2));
  $('reader-font-inc').addEventListener('click', () => applyReaderFontSize((state.readerFontPx || 17) + 2));
  $('reader-bookmark-btn').addEventListener('click', toggleBookmarkCurrent);
  $('reader-copy-btn').addEventListener('click', async () => {
    if (!state.activeArticle) return;
    const text = `${state.activeArticle.title}\n\n${state.activeArticle.fullText || state.activeArticle.bodyPreview || state.activeArticle.summary}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied article text');
    } catch {
      showToast('Unable to copy text');
    }
  });

  // Accurate smooth scroll helper for nav pills & ticker jumps (never gets stuck behind sticky header)
  function scrollToSection(sectionId) {
    const target = document.getElementById(`section-${sectionId}`);
    if (!target) return;
    const header = $('masthead');
    const offset = (header ? header.offsetHeight : 110) + 10;
    const y = Math.max(0, target.getBoundingClientRect().top + window.scrollY - offset);
    window.scrollTo({ top: y, behavior: 'smooth' });
  }

  document.querySelectorAll('.nav-pill').forEach((pill) => {
    pill.addEventListener('click', (e) => {
      e.preventDefault();
      document.querySelectorAll('.nav-pill').forEach((p) => p.classList.toggle('active', p === pill));
      scrollToSection(pill.dataset.target);
    });
  });

  $('btn-ai-settings').addEventListener('click', () => {
    $('gemini-key-input').value = localStorage.getItem(STORAGE_KEYS.geminiKey) || '';
    $('ai-overlay').hidden = false;
  });
  $('ai-close-btn').addEventListener('click', () => ($('ai-overlay').hidden = true));
  $('ai-save-btn').addEventListener('click', () => {
    const key = $('gemini-key-input').value.trim();
    if (key) localStorage.setItem(STORAGE_KEYS.geminiKey, key);
    else localStorage.removeItem(STORAGE_KEYS.geminiKey);
    const interval = $('auto-refresh-select').value;
    localStorage.setItem(STORAGE_KEYS.autoRefresh, interval);
    applyAutoRefresh(interval);
    state.aiBriefCache = {};
    $('ai-overlay').hidden = true;
    showToast(key ? 'Saved Gemini AI key & preferences' : 'Saved refresh preferences');
  });
  $('ai-clear-btn').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.geminiKey);
    $('gemini-key-input').value = '';
    state.aiBriefCache = {};
    showToast('Cleared Gemini API key');
  });

  // Backdrop click & keyboard shortcuts
  document.querySelectorAll('.overlay').forEach((ov) => {
    ov.addEventListener('click', (e) => {
      if (e.target === ov) {
        if (ov.id === 'video-overlay') closeVideoModal();
        else ov.hidden = true;
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeVideoModal();
      document.querySelectorAll('.overlay').forEach((ov) => (ov.hidden = true));
    } else if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
      e.preventDefault();
      $('search-overlay').hidden = false;
      renderSearchResults('');
      setTimeout(() => $('search-input').focus(), 40);
    }
  });

  // Delegated clicks inside islands, ticker, search, bookmarks, match drawer, video player, reader
  document.body.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-search-chip]');
    if (chip) {
      $('search-input').value = chip.dataset.searchChip;
      runLiveSearch(chip.dataset.searchChip);
      return;
    }

    const matchCard = e.target.closest('[data-match-idx]');
    if (matchCard) {
      openMatchDrawer(Number(matchCard.dataset.matchIdx), 'commentary');
      return;
    }

    const matchTab = e.target.closest('[data-match-tab]');
    if (matchTab && typeof state.activeMatchIdx === 'number') {
      openMatchDrawer(state.activeMatchIdx, matchTab.dataset.matchTab);
      return;
    }

    const videoCard = e.target.closest('[data-video-id]');
    if (videoCard) {
      openVideoModal(
        videoCard.dataset.videoId,
        videoCard.dataset.videoTitle,
        videoCard.dataset.videoSource,
        videoCard.dataset.videoTime
      );
      return;
    }

    const nextStory = e.target.closest('[data-reader-next]');
    if (nextStory) {
      openReader(nextStory.dataset.readerNext);
      return;
    }

    const jump = e.target.closest('[data-jump-section]');
    if (jump) {
      scrollToSection(jump.dataset.jumpSection);
      return;
    }

    const aiBtn = e.target.closest('[data-ai-toggle]');
    if (aiBtn) {
      toggleAiBrief(aiBtn.dataset.aiToggle);
      return;
    }

    const secRefresh = e.target.closest('[data-section-refresh]');
    if (secRefresh) {
      refreshNews({ section: secRefresh.dataset.sectionRefresh });
      return;
    }

    const filterBtn = e.target.closest('[data-filter-section]');
    if (filterBtn) {
      state.filters[filterBtn.dataset.filterSection] = filterBtn.dataset.filterVal;
      renderAllIslands(filterBtn.dataset.filterSection);
      return;
    }

    const searchHit = e.target.closest('[data-search-id]');
    if (searchHit) {
      $('search-overlay').hidden = true;
      openReader(searchHit.dataset.searchId);
      return;
    }

    const savedHit = e.target.closest('[data-saved-id]');
    if (savedHit) {
      $('bookmarks-overlay').hidden = true;
      openReader(savedHit.dataset.savedId);
      return;
    }

    const articleEl = e.target.closest('[data-article-id]');
    if (articleEl) {
      openReader(articleEl.dataset.articleId);
    }
  });
}

init();
