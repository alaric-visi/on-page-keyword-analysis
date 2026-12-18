// @ts-nocheck
/**
 * ============================================================================
 * Keyword Analyser — Browser application (fetching, graph, UI)
 * The analysis engine lives in core.js (window.KeywordCore).
 * ============================================================================
 */
import KeywordCore from './core';
import KeywordBackground from './wordfreq-en';

if (typeof window !== 'undefined') {
  window.KeywordCore = KeywordCore;
  window.KeywordBackground = KeywordBackground;
}
if (typeof globalThis !== 'undefined') {
  globalThis.KeywordCore = KeywordCore;
  globalThis.KeywordBackground = KeywordBackground;
}

(function () {
  'use strict';

  const C = KeywordCore || (typeof window !== 'undefined' && window.KeywordCore) || (typeof globalThis !== 'undefined' && globalThis.KeywordCore);
  if (!C) {
    console.error('Keyword Analyser: core.js must be loaded before app.js');
    return;
  }
  if (KeywordBackground && typeof C.setBackground === 'function') {
    C.setBackground(KeywordBackground);
  }

  // ---------------------------------------------------------------------------
  // 1. Display constants
  // ---------------------------------------------------------------------------
  const INTENT_LABELS = {
    transactional: 'TXN',
    commercial: 'COM',
    navigational: 'NAV',
    informational: 'INF'
  };

  const SAMPLE_PRESETS = [
    { id: 'ai-wiki', title: 'Wikipedia — Artificial Intelligence', url: 'https://en.wikipedia.org/wiki/Artificial_intelligence' },
    { id: 'seo-guide', title: 'Wikipedia — Search Engine Optimization', url: 'https://en.wikipedia.org/wiki/Search_engine_optimization' },
    { id: 'ml-wiki', title: 'Wikipedia — Machine Learning', url: 'https://en.wikipedia.org/wiki/Machine_learning' }
  ];

  /** Colours come from CSS custom properties so the stylesheet stays the single source. */
  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  const prefersReducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------------------------------------------------------------------------
  // 2. Fetching
  // ---------------------------------------------------------------------------
  /*
   * Route order:
   *   1. The site's own fetch function (Netlify), when the app is served over
   *      http(s). It returns the real page plus status, redirects, headers and
   *      timing. Its answer is final: a 404 or a blocked address isn't retried.
   *   2. If that endpoint doesn't exist (file://, or a host without the
   *      function): Wikipedia's APIs for Wikipedia pages, then public proxies.
   */
  const PROXY_PATH = (document.querySelector('meta[name="keyword-analyser-proxy"]') || {}).content || '/api/fetch-page';
  // Note: these public proxies can see every URL analysed through them.
  const CORS_PROXIES = [
    { name: 'allorigins', build: (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}` },
    { name: 'codetabs', build: (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}` },
    { name: 'corsproxy.io', build: (u) => `https://corsproxy.io/?${encodeURIComponent(u)}` }
  ];
  const FETCH_TIMEOUT_MS = 14000;
  const WIKI_TIMEOUT_MS = 25000;
  const OWN_PROXY_TIMEOUT_MS = 30000;
  let ownProxyState = /^https?:$/.test(location.protocol) ? 'unknown' : 'unavailable';

  function abortError() {
    const err = new Error('Analysis cancelled');
    err.name = 'AbortError';
    return err;
  }

  /** fetch() + body read with a timeout, linked to the caller's AbortSignal. */
  async function fetchResponse(url, signal, { timeoutMs = FETCH_TIMEOUT_MS, init = {}, read = (res) => res.text() } = {}) {
    if (signal.aborted) throw abortError();
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      return { res, body: await read(res) };
    } catch (err) {
      if (signal.aborted) throw abortError();
      if (timedOut) throw new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`);
      if (err instanceof TypeError) throw new Error('network or CORS error');
      throw err;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  async function fetchText(url, signal, init = {}, timeoutMs = FETCH_TIMEOUT_MS) {
    const { res, body } = await fetchResponse(url, signal, { init, timeoutMs });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return body;
  }

  /** Thrown when the site's own fetch function isn't deployed here. */
  class ProxyUnavailable extends Error {}

  async function fetchViaOwnProxy(url, signal) {
    const endpoint = new URL(PROXY_PATH, location.href);
    endpoint.searchParams.set('url', url);
    let res;
    let data;
    try {
      ({ res, body: data } = await fetchResponse(endpoint.href, signal, {
        timeoutMs: OWN_PROXY_TIMEOUT_MS,
        init: { headers: { Accept: 'application/json' } },
        read: async (r) => ((r.headers.get('content-type') || '').includes('application/json') ? r.json() : null)
      }));
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      if (/timed out/.test(err.message)) throw new Error('The site’s page fetcher timed out. The page may be very slow or very large.');
      throw new ProxyUnavailable(err.message);
    }
    if (res.status === 429) throw new Error('Too many pages fetched in the last minute. Wait a moment and try again.');
    if (!data || typeof data.ok !== 'boolean') throw new ProxyUnavailable(`HTTP ${res.status}`);
    ownProxyState = 'available';
    if (!data.ok) throw new Error(data.message || 'The page couldn’t be fetched.');
    if (data.status >= 400) {
      const err = new Error(`The page returned HTTP ${data.status}${data.statusText ? ` ${data.statusText}` : ''}, so there’s nothing useful to analyse. Check the URL.`);
      err.http = data;
      throw err;
    }
    const { html, ...http } = data;
    return { html, via: 'the site’s page fetcher', headAvailable: undefined, http };
  }

  async function fetchFromWikipedia(apiUrl, signal) {
    const raw = await fetchText(apiUrl, signal, {}, WIKI_TIMEOUT_MS);
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      throw new Error('unexpected response');
    }
    if (data.error) throw new Error(data.error.info || data.error.code || 'API error');
    const parse = data.parse || {};
    const pick = (v) => (typeof v === 'string' ? v : v && v['*']);
    const body = pick(parse.text);
    if (!body) throw new Error('unexpected response');
    const title = escapeHtml(parse.title || '');
    // The article's H1 lives in the skin, not the parser output, so add it back.
    const headHtml = pick(parse.headhtml);
    if (headHtml && /<head[\s>]/i.test(headHtml) && /<body[\s>]/i.test(headHtml)) {
      return { html: `${headHtml}<h1>${title}</h1>${body}</body></html>`, headAvailable: true };
    }
    return {
      html: `<!doctype html><html><head><title>${title} - Wikipedia</title></head><body><h1>${title}</h1>${body}</body></html>`,
      headAvailable: false
    };
  }

  async function fetchFromWikipediaRest(restUrl, pageUrl, signal) {
    const html = await fetchText(restUrl, signal, { headers: { Accept: 'text/html' } }, WIKI_TIMEOUT_MS);
    const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    const title = escapeHtml(titleMatch ? titleMatch[1] : decodeURIComponent(new URL(pageUrl).pathname.split('/').pop()).replace(/_/g, ' '));
    return {
      html: html.replace(/<body([^>]*)>/i, `<body$1><h1>${title}</h1>`).replace(/<title[^>]*>[^<]*<\/title>/i, `<title>${title} - Wikipedia</title>`),
      headAvailable: false
    };
  }

  /** Fetch a page's HTML (and HTTP details when the site's own fetcher is available). */
  async function fetchSource(url, signal, onProgress) {
    const check = C.validateUrl(url);
    if (!check.valid) throw new Error(check.error);
    const target = check.url;
    const failures = [];

    if (ownProxyState !== 'unavailable') {
      onProgress('Fetching the page…');
      try {
        return await fetchViaOwnProxy(target, signal);
      } catch (err) {
        if (!(err instanceof ProxyUnavailable)) throw err;
        ownProxyState = 'unavailable';
        failures.push(`site fetcher: not available (${err.message})`);
      }
    }

    const wikiApi = C.wikipediaApiUrl(target);
    if (wikiApi) {
      onProgress('Fetching from the Wikipedia API…');
      try {
        const wiki = await fetchFromWikipedia(wikiApi, signal);
        return { html: wiki.html, headAvailable: wiki.headAvailable, via: 'Wikipedia API' };
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        failures.push(`Wikipedia API: ${err.message}`);
      }
      onProgress('Trying Wikipedia’s page service…');
      try {
        const rest = await fetchFromWikipediaRest(C.wikipediaRestUrl(target), target, signal);
        return { html: rest.html, headAvailable: false, via: 'Wikipedia REST API' };
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        failures.push(`Wikipedia REST API: ${err.message}`);
      }
    }

    for (const proxy of CORS_PROXIES) {
      onProgress(`Fetching via ${proxy.name}…`);
      try {
        const text = await fetchText(proxy.build(target), signal, {
          headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }
        });
        if (text && C.looksBlocked(text)) throw new Error('got a bot-check page instead of the article');
        if (!text || text.length < 150) throw new Error('empty response');
        if (!C.looksLikeWebPage(text)) throw new Error('response wasn’t a web page');
        return { html: text, via: proxy.name, headAvailable: undefined };
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        failures.push(`${proxy.name}: ${err.message}`);
      }
    }

    const err = new Error(`Couldn’t fetch the page (${failures.join('; ')}). Paste the article or its HTML instead (Paste text or HTML tab).`);
    err.failures = failures;
    throw err;
  }

  // ---------------------------------------------------------------------------
  // 3. Force-directed graph
  // ---------------------------------------------------------------------------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function hexToRgba(hex, alpha) {
    const m = String(hex).trim().match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (!m) return hex;
    return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
  }

  class ForceGraph {
    /**
     * onSelect(index): called when a node is clicked or tapped without dragging.
     */
    constructor(canvas, container, tooltipEl, { onSelect } = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.container = container;
      this.tooltip = tooltipEl;
      this.onSelect = onSelect || (() => {});

      this.nodes = [];
      this.edges = [];
      this.maxWeight = 1;
      this.data = { keywords: [], edges: [], clusters: [] };
      this.dirty = false;
      this.showIntent = true;
      this.selectedKey = null;

      this.visible = false;
      this.animId = null;
      this.quietFrames = 0;
      this.frameBudget = 0;
      this.press = null;
      this.dragging = null;
      this.hoveredNode = null;
      this.lastTap = { key: null, time: 0 };

      this.width = 600;
      this.height = 480;
      this.dpr = window.devicePixelRatio || 1;
      this.step = this.step.bind(this);
      this.readTheme();

      if ('ResizeObserver' in window) {
        new ResizeObserver(() => this.measure()).observe(container);
      } else {
        window.addEventListener('resize', () => this.measure());
      }
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.stop();
        else this.wake();
      });
      this.initEvents();
    }

    readTheme() {
      this.theme = {
        clusters: [1, 2, 3, 4, 5, 6].map((i) => cssVar(`--cluster-${i}`, '#38bdf8')),
        none: cssVar('--cluster-none', '#7d8ca3'),
        text: cssVar('--text-main', '#f1f5f9'),
        muted: cssVar('--text-muted', '#94a3b8'),
        bg: '#0d1017',
        font: getComputedStyle(document.body).fontFamily || 'sans-serif'
      };
    }

    colourFor(cluster) {
      return cluster >= 0 && cluster < this.theme.clusters.length ? this.theme.clusters[cluster] : this.theme.none;
    }

    /** Size the canvas to its container. Returns false while the container is hidden. */
    measure() {
      const rect = this.container.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      this.width = rect.width;
      this.height = rect.height;
      this.dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      for (const n of this.nodes) this.contain(n);
      this.draw();
      return true;
    }

    contain(n) {
      n.x = clamp(n.x, n.halfWidth, this.width - n.halfWidth);
      n.y = clamp(n.y, n.radius + 4, this.height - n.radius - n.labelDepth);
    }

    show() {
      this.visible = true;
      this.measure();
      if (this.dirty) this.layout();
      this.draw();
      this.wake();
    }

    hide() {
      this.visible = false;
      this.stop();
      this.hideTooltip();
    }

    setData(keywords, edges, clusters, showIntent) {
      this.data = { keywords: keywords || [], edges: edges || [], clusters: clusters || [] };
      this.showIntent = showIntent;
      this.dirty = true;
      if (this.visible) this.show();
    }

    setShowIntent(showIntent) {
      this.showIntent = showIntent;
      if (this.nodes.length) {
        this.layout(true);
        this.draw();
      }
    }

    setSelected(key) {
      this.selectedKey = key;
      this.draw();
    }

    /** Build nodes; terms already on screen keep their position and pin state. */
    layout(keepPositions = false) {
      this.dirty = false;
      const previous = new Map(this.nodes.map((n) => [n.key, n]));
      const keywords = this.data.keywords.slice(0, C.GRAPH_NODE_LIMIT);
      const maxFreq = Math.max(1, ...keywords.map((k) => k.freq));
      const cx = this.width / 2;
      const cy = this.height / 2;
      const ctx = this.ctx;
      ctx.font = `500 12px ${this.theme.font}`;

      this.nodes = keywords.map((kw, i) => {
        const radius = Math.round(7 + 19 * Math.sqrt(kw.freq / maxFreq));
        const labelWidth = ctx.measureText(kw.word).width;
        const tagged = this.showIntent && !!kw.intent;
        const old = previous.get(kw.key);
        // Deterministic start: a golden-angle spiral, most frequent terms nearest the centre
        const angle = i * 2.39996;
        const dist = 24 + 22 * Math.sqrt(i);
        const cluster = this.data.clusters[i] === undefined ? -1 : this.data.clusters[i];
        return {
          index: i,
          key: kw.key,
          word: kw.word,
          forms: kw.forms,
          freq: kw.freq,
          density: kw.density,
          lift: kw.lift,
          intent: kw.intent || null,
          cluster,
          colour: this.colourFor(cluster),
          radius,
          labelWidth,
          labelDepth: tagged ? 34 : 20,
          halfWidth: Math.max(radius, labelWidth / 2) + 4,
          x: old ? old.x : cx + Math.cos(angle) * dist,
          y: old ? old.y : cy + Math.sin(angle) * dist,
          vx: 0,
          vy: 0,
          isPinned: old ? old.isPinned : false
        };
      });
      if (keepPositions) return;
      this.edges = this.data.edges
        .filter(([a, b]) => a < this.nodes.length && b < this.nodes.length)
        .map(([a, b, w]) => ({ a: this.nodes[a], b: this.nodes[b], w }));
      this.maxWeight = Math.max(1, ...this.edges.map((e) => e.w));
      this.hoveredNode = null;
      this.hideTooltip();
    }

    /** Run the simulation until it settles (instantly when reduced motion is preferred). */
    wake() {
      if (!this.visible || document.hidden || !this.nodes.length) return;
      if (prefersReducedMotion() && !this.dragging) {
        this.stop();
        for (let i = 0; i < 600; i++) {
          if (this.updatePhysics() < 0.01 * this.nodes.length && i > 30) break;
        }
        this.draw();
        return;
      }
      this.quietFrames = 0;
      this.frameBudget = 900;
      if (!this.animId) this.animId = requestAnimationFrame(this.step);
    }

    stop() {
      if (this.animId) cancelAnimationFrame(this.animId);
      this.animId = null;
    }

    step() {
      this.animId = null;
      const energy = this.updatePhysics();
      this.draw();
      this.quietFrames = energy < 0.01 * this.nodes.length ? this.quietFrames + 1 : 0;
      this.frameBudget -= 1;
      const settled = this.quietFrames >= 45 || this.frameBudget <= 0;
      if (this.dragging || !settled) this.animId = requestAnimationFrame(this.step);
    }

    updatePhysics() {
      const nodes = this.nodes;
      const n = nodes.length;
      const fx = new Float64Array(n);
      const fy = new Float64Array(n);
      const cx = this.width / 2;
      const cy = this.height / 2;

      // Repulsion, using each node's footprint including its label
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;
          const minDist = a.halfWidth + b.halfWidth + 10;
          if (dist < minDist * 2.4) {
            const f = 1400 / (dist * dist) + (dist < minDist ? (minDist - dist) * 0.6 : 0);
            fx[i] += (dx / dist) * f;
            fy[i] += (dy / dist) * f;
            fx[j] -= (dx / dist) * f;
            fy[j] -= (dy / dist) * f;
          }
        }
      }

      // Springs along co-occurrence links: stronger links pull closer
      for (const e of this.edges) {
        const dx = e.b.x - e.a.x;
        const dy = e.b.y - e.a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const strength = e.w / this.maxWeight;
        const rest = e.a.halfWidth + e.b.halfWidth + 30 + (1 - strength) * 80;
        const f = (dist - rest) * 0.0025 * (0.4 + 0.6 * strength);
        fx[e.a.index] += (dx / dist) * f;
        fy[e.a.index] += (dy / dist) * f;
        fx[e.b.index] -= (dx / dist) * f;
        fy[e.b.index] -= (dy / dist) * f;
      }

      let energy = 0;
      for (let i = 0; i < n; i++) {
        const node = nodes[i];
        if (node === this.dragging || node.isPinned) {
          node.vx = 0;
          node.vy = 0;
          continue;
        }
        let ax = fx[i] + (cx - node.x) * 0.0005;
        let ay = fy[i] + (cy - node.y) * 0.0014;
        const left = node.halfWidth;
        const right = this.width - node.halfWidth;
        const top = node.radius + 4;
        const bottom = this.height - node.radius - node.labelDepth;
        if (node.x < left) ax += (left - node.x) * 0.25;
        if (node.x > right) ax -= (node.x - right) * 0.25;
        if (node.y < top) ay += (top - node.y) * 0.25;
        if (node.y > bottom) ay -= (node.y - bottom) * 0.25;

        node.vx = (node.vx + ax * 0.05) * 0.9;
        node.vy = (node.vy + ay * 0.05) * 0.9;
        node.x += node.vx;
        node.y += node.vy;
        this.contain(node);
        energy += node.vx * node.vx + node.vy * node.vy;
      }
      return energy;
    }

    draw() {
      const ctx = this.ctx;
      const t = this.theme;
      ctx.clearRect(0, 0, this.width, this.height);
      const focus = this.dragging || this.hoveredNode;

      for (const e of this.edges) {
        const s = e.w / this.maxWeight;
        const touches = focus && (e.a === focus || e.b === focus);
        let alpha = 0.14 + 0.4 * s;
        if (focus) alpha = touches ? Math.min(0.9, alpha + 0.35) : alpha * 0.35;
        ctx.beginPath();
        ctx.strokeStyle = touches ? hexToRgba(focus.colour, alpha) : `rgba(148, 163, 184, ${alpha})`;
        ctx.lineWidth = 1 + 2.5 * s;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const node of this.nodes) {
        const isFocus = node === focus;
        const isSelected = node.key === this.selectedKey;

        if (isFocus || isSelected) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, node.radius + 5, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba(node.colour, isSelected ? 0.9 : 0.5);
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(node.colour, 0.28);
        ctx.fill();
        ctx.lineWidth = node.isPinned ? 3 : 1.5;
        ctx.strokeStyle = node.colour;
        ctx.stroke();

        if (node.isPinned) {
          ctx.beginPath();
          ctx.arc(node.x + node.radius * 0.72, node.y - node.radius * 0.72, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = node.colour;
          ctx.fill();
        }

        if (node.radius >= 14) {
          ctx.font = `600 11px ${t.font}`;
          ctx.fillStyle = t.text;
          ctx.fillText(String(node.freq), node.x, node.y + 0.5);
        }

        // Full label below the node, with a halo so it stays legible over links
        const labelY = node.y + node.radius + 11;
        ctx.font = `500 12px ${t.font}`;
        ctx.lineJoin = 'round';
        ctx.lineWidth = 4;
        ctx.strokeStyle = t.bg;
        ctx.strokeText(node.word, node.x, labelY);
        ctx.fillStyle = t.text;
        ctx.fillText(node.word, node.x, labelY);
        if (this.showIntent && node.intent) {
          ctx.font = `600 11px ${t.font}`;
          ctx.strokeText(INTENT_LABELS[node.intent], node.x, labelY + 14);
          ctx.fillStyle = t.muted;
          ctx.fillText(INTENT_LABELS[node.intent], node.x, labelY + 14);
        }
      }
    }

    findNodeAt(x, y) {
      for (let i = this.nodes.length - 1; i >= 0; i--) {
        const node = this.nodes[i];
        const dx = x - node.x;
        const dy = y - node.y;
        const r = Math.max(node.radius, 12); // generous target for small nodes and touch
        if (dx * dx + dy * dy <= r * r) return node;
        // The label is part of the target too
        if (Math.abs(dx) <= node.labelWidth / 2 + 2 && y > node.y + node.radius && y < node.y + node.radius + 20) return node;
      }
      return null;
    }

    initEvents() {
      const pos = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
      };

      // On touch screens, a drag that starts on a node moves the node instead of scrolling the page
      this.canvas.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        if (!t || e.touches.length > 1) return;
        const rect = this.canvas.getBoundingClientRect();
        if (this.findNodeAt(t.clientX - rect.left, t.clientY - rect.top)) e.preventDefault();
      }, { passive: false });

      this.canvas.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const p = pos(e);
        const hit = this.findNodeAt(p.x, p.y);
        if (!hit) return;
        // Keep the grab offset so a node picked up by its label doesn't jump under the pointer
        this.press = { node: hit, x: p.x, y: p.y, dx: hit.x - p.x, dy: hit.y - p.y, type: e.pointerType };
        this.canvas.setPointerCapture(e.pointerId);
      });

      this.canvas.addEventListener('pointermove', (e) => {
        const p = pos(e);
        if (this.press) {
          if (!this.dragging && Math.hypot(p.x - this.press.x, p.y - this.press.y) > 4) {
            this.dragging = this.press.node;
            this.canvas.classList.add('grabbing');
            this.hideTooltip();
            this.wake();
          }
          if (this.dragging) {
            this.dragging.x = p.x + this.press.dx;
            this.dragging.y = p.y + this.press.dy;
            this.contain(this.dragging);
            if (!this.animId) this.draw();
          }
          return;
        }
        if (e.pointerType !== 'mouse') return;
        const hit = this.findNodeAt(p.x, p.y);
        this.canvas.classList.toggle('over-node', !!hit);
        if (hit !== this.hoveredNode) {
          this.hoveredNode = hit;
          if (hit) this.showTooltipAt(hit);
          else this.hideTooltip();
          if (!this.animId) this.draw();
        }
      });

      const release = (e) => {
        if (!this.press) return;
        const { node, type } = this.press;
        if (this.dragging) {
          // Dropping a node pins it where it was placed
          node.isPinned = true;
          this.dragging = null;
          this.canvas.classList.remove('grabbing');
          if (type === 'mouse') {
            this.hoveredNode = node;
            this.showTooltipAt(node);
          }
          this.wake();
        } else if (e.type === 'pointerup') {
          if (type !== 'mouse') {
            // Double-tap toggles the pin on touch screens
            const now = Date.now();
            if (this.lastTap.key === node.key && now - this.lastTap.time < 350) {
              node.isPinned = !node.isPinned;
              this.lastTap = { key: null, time: 0 };
              this.draw();
              this.wake();
            } else {
              this.lastTap = { key: node.key, time: now };
            }
          }
          this.onSelect(node.index);
        }
        this.press = null;
        if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
      };
      this.canvas.addEventListener('pointerup', release);
      this.canvas.addEventListener('pointercancel', release);

      this.canvas.addEventListener('dblclick', (e) => {
        const p = pos(e);
        const hit = this.findNodeAt(p.x, p.y);
        if (!hit) return;
        hit.isPinned = !hit.isPinned;
        if (hit === this.hoveredNode) this.showTooltipAt(hit);
        this.draw();
        this.wake();
      });

      this.canvas.addEventListener('pointerleave', () => {
        if (this.press) return;
        this.hoveredNode = null;
        this.canvas.classList.remove('over-node');
        this.hideTooltip();
        if (!this.animId) this.draw();
      });
    }

    showTooltipAt(node) {
      if (!this.tooltip) return;
      this.tooltip.style.display = 'flex';
      this.tooltip.style.left = `${clamp(node.x, 140, this.width - 140)}px`;
      this.tooltip.style.top = `${node.y - node.radius}px`;
      const row1 = [`Used ${node.freq} time${node.freq === 1 ? '' : 's'}`];
      if (typeof node.density === 'number') row1.push(`${node.density.toFixed(2)}% of words`);
      if (node.lift) row1.push(`${node.lift}× more likely near top keywords`);
      const row2 = [];
      if (node.forms && node.forms.length > 1) row2.push(`Also: ${node.forms.slice(1, 4).join(', ')}`);
      if (this.showIntent && node.intent) row2.push(`Intent signal: ${node.intent}`);
      row2.push(node.isPinned ? 'Pinned; double-click to unpin' : 'Drag to pin');
      this.tooltip.querySelector('.tooltip-title').textContent = node.word;
      this.tooltip.querySelector('.tooltip-row-1').textContent = row1.join(', ');
      this.tooltip.querySelector('.tooltip-row-2').textContent = row2.join('. ');
    }

    hideTooltip() {
      if (this.tooltip) this.tooltip.style.display = 'none';
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Helpers
  // ---------------------------------------------------------------------------
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /** Yield so status text can paint (falls back to a timer in background tabs, where rAF pauses). */
  const nextFrame = () => new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    requestAnimationFrame(() => setTimeout(finish, 0));
    setTimeout(finish, 60);
  });

  const capitalise = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  const plural = (n, word, many) => `${Number(n).toLocaleString()} ${n === 1 ? word : many || `${word}s`}`;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // ---------------------------------------------------------------------------
  // 5. Application UI
  // ---------------------------------------------------------------------------
  const GROUP_LABELS = { content: 'Content', onPage: 'On-page', target: 'Target keyword' };
  const STATUS_TEXT = { good: 'Pass', warning: 'Warning', poor: 'Problem', info: 'Note', na: 'Not available' };
  const STATUS_SYMBOL = { good: '✓', warning: '!', poor: '✕', info: 'i', na: '–' };
  const MATCH_SYMBOL = { exact: '✓', variant: '≈', partial: '~', none: '✕', na: '–' };
  const MATCH_TEXT = {
    exact: 'Exact match',
    variant: 'Variant (e.g. plural)',
    partial: 'All words present, not as a phrase',
    none: 'Missing',
    na: 'Not available'
  };
  const CONTENT_TARGETS = { readability: '50 or more', depth: '600+ words', repetition: '78% or more', stuffing: 'Under 4%' };
  const PLACEMENT_FIELDS = ['title', 'h1', 'intro', 'meta', 'url', 'subheadings', 'alt'];
  const PLACE_LABELS = { title: 'Title', h1: 'H1', subheadings: 'Subheading', intro: 'Intro', meta: 'Meta', url: 'URL', alt: 'Alt text' };
  const SET_NOTES = {
    frequency: 'The most frequent terms. Select one to see it in context.',
    phrase: 'Phrases used at least twice; fragments of longer phrases are folded in.',
    related: 'Words that appear near the top keywords more often than chance would predict.',
    entities: 'Names of people, organisations, places and other proper nouns. Types are guesses from the surrounding words.'
  };
  const RECS_VISIBLE = 5;

  function initApp() {
    const $ = (id) => document.getElementById(id);

    const inputUrl = $('input-url');
    const inputText = $('input-text');
    const urlWrapper = $('url-wrapper');
    const textWrapper = $('text-wrapper');
    const modeTabs = Array.from(document.querySelectorAll('.mode-tab'));
    const presetSelect = $('select-presets');
    const btnAnalyze = $('btn-analyze');
    const btnAnalyzeText = $('btn-analyze-text');
    const btnExport = $('btn-export');
    const exportMenu = $('export-menu');
    const btnCopy = $('btn-copy');
    const btnShare = $('btn-share');
    const btnPrint = $('btn-print');
    const inputCompetitors = $('input-competitors');

    const checkStopwords = $('check-stopwords');
    const checkStem = $('check-stem');
    const checkIntent = $('check-intent');
    const inputMaxKeywords = $('input-max-keywords');
    const inputMinPhrase = $('input-min-phrase');
    const inputTarget = $('input-target');

    const loaderCard = $('loader-card');
    const emptyCard = $('empty-card');
    const resultsContainer = $('results-container');
    const toastContainer = $('toast-container');

    // Studio Layout Elements
    const viewSplitBtn = $('view-split-btn');
    const viewInputBtn = $('view-input-btn');
    const viewOutputBtn = $('view-output-btn');
    const panelInput = $('panel-input');
    const panelOutput = $('panel-output');
    const splitResizer = $('split-resizer');
    const workspace = $('workspace');
    const btnClearInput = $('btn-clear-input');

    let currentViewMode = 'split';
    let splitPercent = 38;

    function setViewMode(mode) {
      currentViewMode = mode;
      [
        [viewSplitBtn, 'split'],
        [viewInputBtn, 'input'],
        [viewOutputBtn, 'output']
      ].forEach(([btn, m]) => {
        if (btn) {
          btn.classList.toggle('active', mode === m);
          btn.setAttribute('aria-pressed', String(mode === m));
        }
      });

      if (!panelInput || !panelOutput) return;

      if (mode === 'split') {
        panelInput.style.display = 'flex';
        panelOutput.style.display = 'flex';
        if (splitResizer) splitResizer.style.display = 'flex';
        applySplit(splitPercent);
      } else if (mode === 'input') {
        panelInput.style.display = 'flex';
        panelInput.style.width = '100%';
        panelOutput.style.display = 'none';
        if (splitResizer) splitResizer.style.display = 'none';
      } else if (mode === 'output') {
        panelInput.style.display = 'none';
        panelOutput.style.display = 'flex';
        panelOutput.style.width = '100%';
        if (splitResizer) splitResizer.style.display = 'none';
      }
      setTimeout(() => { if (graph) graph.measure(); }, 50);
    }

    function applySplit(percent) {
      splitPercent = percent;
      if (splitResizer) {
        splitResizer.setAttribute('aria-valuenow', String(Math.round(percent)));
        splitResizer.setAttribute('aria-valuetext', `Source panel ${Math.round(percent)}% wide`);
      }
      if (currentViewMode === 'split' && window.innerWidth > 900 && panelInput && panelOutput) {
        panelInput.style.width = `calc(${percent}% - 3px)`;
        panelOutput.style.width = `calc(${100 - percent}% - 3px)`;
      }
      if (graph) graph.measure();
    }

    if (viewSplitBtn) viewSplitBtn.addEventListener('click', () => setViewMode('split'));
    if (viewInputBtn) viewInputBtn.addEventListener('click', () => setViewMode('input'));
    if (viewOutputBtn) viewOutputBtn.addEventListener('click', () => setViewMode('output'));

    if (btnClearInput) {
      btnClearInput.addEventListener('click', () => {
        if (currentMode === 'url') {
          inputUrl.value = '';
          inputUrl.focus();
        } else {
          inputText.value = '';
          const tc = $('text-count');
          if (tc) tc.textContent = '0 words';
          inputText.focus();
        }
      });
    }

    function initResizer() {
      if (!splitResizer || !workspace) return;
      let isDragging = false;

      splitResizer.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        isDragging = true;
        splitResizer.classList.add('is-resizing');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        splitResizer.setPointerCapture(e.pointerId);
      });

      splitResizer.addEventListener('pointermove', (e) => {
        if (!isDragging) return;
        const rect = workspace.getBoundingClientRect();
        const rawPercent = ((e.clientX - rect.left) / rect.width) * 100;
        applySplit(Math.min(75, Math.max(22, rawPercent)));
      });

      const stopDragging = (e) => {
        if (!isDragging) return;
        isDragging = false;
        splitResizer.classList.remove('is-resizing');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        try { splitResizer.releasePointerCapture(e.pointerId); } catch {}
      };

      splitResizer.addEventListener('pointerup', stopDragging);
      splitResizer.addEventListener('pointercancel', stopDragging);
      splitResizer.addEventListener('dblclick', () => applySplit(38));

      splitResizer.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 10 : 2;
        let next = null;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = splitPercent - step;
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = splitPercent + step;
        else if (e.key === 'Home') next = 22;
        else if (e.key === 'End') next = 75;
        else if (e.key === 'Enter') next = 38;
        if (next !== null) {
          e.preventDefault();
          applySplit(Math.min(75, Math.max(22, next)));
        }
      });
    }

    initResizer();
    window.addEventListener('resize', () => {
      if (window.innerWidth <= 900) {
        if (panelInput) panelInput.style.width = '100%';
        if (panelOutput) panelOutput.style.width = '100%';
      } else {
        applySplit(splitPercent);
      }
    });

    // State
    let currentMode = 'url';
    let currentSource = null; // cached extracted content, so option changes don't re-fetch
    let currentResults = null;
    let activeController = null; // set while a fetch/analysis is in flight
    let activeSet = 'frequency';
    let activeView = 'table';
    let recsExpanded = false;
    let extractedRendered = false;
    let context = null; // { set, key, word, all }
    let currentCompetitors = []; // [{ url, label, source, results } | { url, label, error }]
    let currentComparison = null;
    let compareContextTerm = null;
    const sortState = {
      frequency: { key: 'freq', dir: 'desc' },
      phrase: { key: 'freq', dir: 'desc' },
      related: { key: 'rank', dir: 'asc' },
      entities: { key: 'freq', dir: 'desc' }
    };

    const graph = new ForceGraph($('graph-canvas'), $('graph-frame'), $('graph-tooltip'), {
      onSelect: (index) => {
        const term = termsFor(activeSet)[index];
        if (term) openContext(term);
      }
    });

    function showToast(message, type = 'info') {
      const toast = el('div', `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`, message);
      if (type === 'error') toast.setAttribute('role', 'alert');
      toast.addEventListener('click', () => toast.remove());
      toastContainer.appendChild(toast);
      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(10px)';
        setTimeout(() => toast.remove(), 250);
      }, type === 'error' ? 9000 : 3500);
    }

    function setStatus(text) {
      $('loader-status').textContent = text;
    }

    function setBusy(busy) {
      btnAnalyze.disabled = busy;
      btnAnalyzeText.disabled = busy;
      loaderCard.hidden = !busy;
      if (busy) {
        emptyCard.hidden = true;
        resultsContainer.hidden = true;
        graph.stop();
      } else {
        // On failure or cancel, the previous results stay on screen
        resultsContainer.hidden = !currentResults;
        emptyCard.hidden = !!currentResults;
        if (currentResults) graph.wake();
      }
    }

    function readOptions() {
      const opts = C.normaliseOptions({
        removeStopwords: checkStopwords.checked,
        stemWords: checkStem.checked,
        maxKeywords: inputMaxKeywords.value,
        minWordLength: 2,
        minPhraseWords: inputMinPhrase.value,
        target: inputTarget.value
      });
      inputMaxKeywords.value = opts.maxKeywords;
      inputMinPhrase.value = opts.minPhraseWords;
      return opts;
    }

    function analyseSource(source) {
      const t0 = performance.now();
      const results = C.analyse(source, readOptions());
      results.stats.extractionTime = (source.fetchTime || 0) + (performance.now() - t0) / 1000;
      return results;
    }

    // --- Input mode tabs (arrow keys move between tabs) -----------------------
    function selectMode(mode, focus) {
      currentMode = mode;
      modeTabs.forEach((tab) => {
        const on = tab.dataset.mode === mode;
        tab.classList.toggle('active', on);
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
        if (on && focus) tab.focus();
      });
      urlWrapper.hidden = mode !== 'url';
      textWrapper.hidden = mode === 'url';
      const modeTag = $('input-mode-tag');
      if (modeTag) modeTag.textContent = mode === 'url' ? 'URL Mode' : 'Text Mode';
      const label = $('btn-analyze-label');
      if (label) label.textContent = mode === 'url' ? 'Analyse Page' : 'Analyse Text';
    }
    modeTabs.forEach((tab, i) => {
      tab.addEventListener('click', () => selectMode(tab.dataset.mode));
      tab.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const next = modeTabs[(i + (e.key === 'ArrowRight' ? 1 : modeTabs.length - 1)) % modeTabs.length];
        selectMode(next.dataset.mode, true);
      });
    });

    // Presets
    SAMPLE_PRESETS.forEach((preset) => {
      const opt = document.createElement('option');
      opt.value = preset.url;
      opt.textContent = preset.title;
      presetSelect.appendChild(opt);
    });
    presetSelect.addEventListener('change', (e) => {
      if (!e.target.value) return;
      inputUrl.value = e.target.value;
      selectMode('url');
    });

    // Text area: live word count and Ctrl/Cmd+Enter
    const updateTextCount = () => {
      const n = (inputText.value.match(/[\p{L}\p{N}]+/gu) || []).length;
      $('text-count').textContent = plural(n, 'word');
    };
    inputText.addEventListener('input', updateTextCount);
    inputText.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        runAnalysis();
      }
    });

    // --- Options: intent tags are display-only; everything else re-runs on the cached content
    checkIntent.addEventListener('change', () => {
      renderTerms();
      graph.setShowIntent(checkIntent.checked);
    });

    function rerunFromCache() {
      readOptions();
      if (!currentSource || activeController) return;
      try {
        currentResults = analyseSource(currentSource);
        refreshComparison();
        renderResults(currentResults);
        updateAddressBar();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
    [checkStopwords, checkStem, inputMaxKeywords, inputMinPhrase].forEach((input) => {
      input.addEventListener('change', rerunFromCache);
    });
    let targetTimer = null;
    inputTarget.addEventListener('input', () => {
      clearTimeout(targetTimer);
      targetTimer = setTimeout(rerunFromCache, 450);
    });
    inputTarget.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      clearTimeout(targetTimer);
      if (currentSource) rerunFromCache();
      else runAnalysis();
    });

    // --- Export menu (keyboard accessible) -----------------------------------
    const menuItems = Array.from(exportMenu.querySelectorAll('[role="menuitem"]'));
    function setMenu(open, focusFirst) {
      exportMenu.classList.toggle('show', open);
      btnExport.setAttribute('aria-expanded', String(open));
      if (open && focusFirst) menuItems[0].focus();
    }
    btnExport.addEventListener('click', (e) => {
      e.stopPropagation();
      setMenu(!exportMenu.classList.contains('show'), e.detail === 0);
    });
    btnExport.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMenu(true, true);
      }
    });
    exportMenu.addEventListener('keydown', (e) => {
      const i = menuItems.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        menuItems[(i + (e.key === 'ArrowDown' ? 1 : menuItems.length - 1)) % menuItems.length].focus();
      } else if (e.key === 'Escape') {
        setMenu(false);
        btnExport.focus();
      } else if (e.key === 'Tab') {
        setMenu(false);
      }
    });
    window.addEventListener('click', () => setMenu(false));
    menuItems.forEach((item) => {
      item.addEventListener('click', () => {
        setMenu(false);
        btnExport.focus();
        if (item.dataset.format === 'csv') exportCSV();
        else exportJSON();
      });
    });

    btnCopy.addEventListener('click', copyMarkdownReport);

    // --- Analysis ------------------------------------------------------------
    btnAnalyze.addEventListener('click', runAnalysis);
    btnAnalyzeText.addEventListener('click', runAnalysis);
    inputUrl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runAnalysis();
    });
    $('btn-cancel').addEventListener('click', () => {
      if (activeController) activeController.abort();
    });

    async function runAnalysis() {
      if (activeController) return; // one analysis at a time
      const isRawText = currentMode === 'text';
      const inputVal = (isRawText ? inputText.value : inputUrl.value).trim();

      if (!inputVal) {
        showToast(isRawText ? 'Paste some text or HTML to analyse' : 'Enter a URL to analyse', 'error');
        return;
      }
      let checkedUrl = null;
      let competitorUrls = [];
      if (!isRawText) {
        const check = C.validateUrl(inputVal);
        if (!check.valid) {
          showToast(check.error, 'error');
          return;
        }
        checkedUrl = check.url;
        const comp = readCompetitorUrls(checkedUrl);
        competitorUrls = comp.urls;
        comp.problems.forEach((msg) => showToast(msg, 'error'));
      }

      const controller = new AbortController();
      activeController = controller;
      setStatus(isRawText ? 'Parsing text…' : 'Starting…');
      setBusy(true);

      try {
        let source;
        if (isRawText) {
          source = C.sourceFromText(inputVal);
        } else {
          const t0 = performance.now();
          const fetched = await fetchSource(inputVal, controller.signal, setStatus);
          setStatus('Extracting readable article content…');
          await nextFrame();
          source = makeUrlSource(inputVal, checkedUrl, fetched, (performance.now() - t0) / 1000);
        }
        const competitors = [];
        for (let i = 0; i < competitorUrls.length; i++) {
          const url = competitorUrls[i];
          const label = `Competitor ${i + 1}`;
          setStatus(`Fetching competitor ${i + 1} of ${competitorUrls.length} (${hostOf(url)})…`);
          try {
            const t1 = performance.now();
            const fetched = await fetchSource(url, controller.signal, () => {});
            competitors.push({ url, label, source: makeUrlSource(url, url, fetched, (performance.now() - t1) / 1000) });
          } catch (err) {
            if (err.name === 'AbortError') throw err;
            competitors.push({ url, label, error: err.message.replace(/ Paste the article.*$/, '') });
          }
        }
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        setStatus('Analysing content and page…');
        await nextFrame();
        const results = analyseSource(source);
        currentSource = source;
        currentResults = results;
        currentCompetitors = competitors;
        compareContextTerm = null;
        refreshComparison();
        extractedRendered = false;
        recsExpanded = false;
        closeContext();
        renderResults(results);
        updateAddressBar();
        saveHistory(results);
        const via = source.via ? ` via ${source.via}` : '';
        const compared = currentComparison ? `, compared with ${plural(currentComparison.competitorCount, 'competitor')}` : '';
        showToast(`Analysis complete: ${results.stats.wordsProcessed.toLocaleString()} words${via}${compared}`, 'success');
      } catch (err) {
        if (err.name === 'AbortError') {
          showToast('Analysis cancelled');
        } else {
          console.error(err);
          showToast(err.message || 'Analysis failed. Check your input or connection.', 'error');
        }
      } finally {
        activeController = null;
        setBusy(false);
      }
    }

    // --- Sources, competitors and comparison -----------------------------------
    const MAX_COMPETITORS = 4;

    function makeUrlSource(entered, checkedUrl, fetched, fetchTime) {
      const pageUrl = fetched.http && fetched.http.finalUrl ? fetched.http.finalUrl : checkedUrl;
      const extracted = C.extractFromHTML(fetched.html, { url: pageUrl, headAvailable: fetched.headAvailable });
      return {
        kind: 'url',
        label: entered,
        url: pageUrl,
        requestedUrl: checkedUrl,
        title: extracted.title,
        blocks: extracted.blocks,
        page: extracted.page,
        via: fetched.via,
        http: fetched.http || null,
        fetchTime
      };
    }

    /** Competitor URLs from the textarea: valid, distinct, not the main page, at most four. */
    function readCompetitorUrls(mainUrl) {
      const urls = [];
      const problems = [];
      const seen = new Set([mainUrl]);
      inputCompetitors.value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).forEach((raw) => {
        const check = C.validateUrl(raw);
        if (!check.valid) problems.push(`${raw}: ${check.error}`);
        else if (!seen.has(check.url)) {
          seen.add(check.url);
          urls.push(check.url);
        }
      });
      if (urls.length > MAX_COMPETITORS) problems.push(`Only the first ${MAX_COMPETITORS} competitor URLs are compared.`);
      return { urls: urls.slice(0, MAX_COMPETITORS), problems };
    }

    function hostOf(url) {
      try {
        return new URL(url).hostname.replace(/^www\./, '');
      } catch (e) {
        return url;
      }
    }

    function refreshComparison() {
      const ok = currentCompetitors.filter((c) => c.source);
      const opts = { ...readOptions(), target: '' };
      ok.forEach((c) => {
        c.results = C.analyse(c.source, opts);
      });
      currentComparison = ok.length ? C.compareSources({ source: currentSource, results: currentResults }, ok) : null;
      if (currentComparison) {
        // Map comparison page rows back to competitor labels and URLs
        ok.forEach((c, i) => {
          currentComparison.pages[i + 1].label = c.label;
          currentComparison.pages[i + 1].url = c.url;
        });
      }
    }

    function renderComparison() {
      const card = $('compare-card');
      const failed = currentCompetitors.filter((c) => c.error);
      if (!currentComparison && !failed.length) {
        card.hidden = true;
        return;
      }
      card.hidden = false;
      const cmp = currentComparison;
      const ok = currentCompetitors.filter((c) => c.source);
      $('compare-count').textContent = `${plural(ok.length, 'competitor')}${failed.length ? `, ${failed.length} couldn’t be fetched` : ''}`;

      // Pages table
      const table = $('compare-pages');
      table.innerHTML = '';
      table.appendChild(el('caption', 'visually-hidden', 'Your page compared with competitor pages'));
      const head = el('thead');
      const hr = el('tr');
      ['Page', 'Words', 'Score', 'Readability', 'Intent', 'Distinctive terms'].forEach((label, i) => {
        const th = el('th', i > 0 && i < 4 ? 'num' : '', label);
        th.scope = 'col';
        hr.appendChild(th);
      });
      head.appendChild(hr);
      const body = el('tbody');
      const pageRow = (p, isMine) => {
        const tr = el('tr', isMine ? 'is-target' : '');
        const th = el('th', 'compare-page');
        th.scope = 'row';
        th.appendChild(el('span', 'compare-label', p.label));
        if (!isMine) {
          const a = el('a', 'compare-host', hostOf(p.url));
          a.href = p.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.title = p.title || p.url;
          th.appendChild(a);
        }
        tr.appendChild(th);
        [p.words.toLocaleString(), String(p.score), String(p.readability)].forEach((v) => tr.appendChild(el('td', 'num', v)));
        tr.appendChild(el('td', '', capitalise(p.intent)));
        tr.appendChild(el('td', 'compare-distinctive', p.distinctive.join(', ') || '—'));
        return tr;
      };
      if (cmp) body.appendChild(pageRow(cmp.pages[0], true));
      // Competitors in the order they were entered, including any that couldn't be fetched
      let okIndex = 0;
      currentCompetitors.forEach((c) => {
        if (c.source && cmp) {
          okIndex += 1;
          body.appendChild(pageRow(cmp.pages[okIndex], false));
          return;
        }
        const tr = el('tr', 'compare-failed');
        const th = el('th', 'compare-page');
        th.scope = 'row';
        th.append(el('span', 'compare-label', c.label), el('span', 'compare-host', hostOf(c.url)));
        const td = el('td', '', `Couldn’t fetch: ${c.error}`);
        td.colSpan = 5;
        tr.append(th, td);
        body.appendChild(tr);
      });
      table.append(head, body);

      const gapsWrap = $('compare-gaps');
      gapsWrap.innerHTML = '';
      $('compare-gap-note').textContent = cmp
        ? `Terms used at least twice by ${cmp.need} or more of the ${plural(cmp.competitorCount, 'competitor')}, which your page doesn’t use or uses far less. Select one to see how competitors use it.`
        : '';
      if (cmp && cmp.gaps.length) {
        const gt = el('table', 'terms-table compare-gap-table');
        gt.appendChild(el('caption', 'visually-hidden', 'Topics competitors cover that your page lacks'));
        const gh = el('thead');
        const ghr = el('tr');
        ['Term', 'Used by', 'Their rate', 'Your rate', 'Status'].forEach((label, i) => {
          const th = el('th', i === 2 || i === 3 ? 'num' : '');
          th.scope = 'col';
          th.appendChild(el('span', 'th-plain', label));
          if (i === 2 || i === 3) th.title = 'Uses per 1,000 words';
          ghr.appendChild(th);
        });
        gh.appendChild(ghr);
        const gb = el('tbody');
        cmp.gaps.forEach((g) => {
          const tr = el('tr');
          const th = el('th');
          th.scope = 'row';
          const btn = el('button', 'term-btn', g.term);
          btn.type = 'button';
          btn.setAttribute('aria-label', `${g.term}: see how competitors use it`);
          btn.addEventListener('click', () => openCompetitorContext(g));
          th.appendChild(btn);
          tr.appendChild(th);
          const users = el('td');
          const chips = el('span', 'place-chips');
          g.competitors.forEach((ci) => chips.appendChild(el('span', 'place-chip', ok[ci].label.replace('Competitor ', 'C'))));
          users.appendChild(chips);
          users.title = g.competitors.map((ci) => `${ok[ci].label}: ${hostOf(ok[ci].url)}`).join('\n');
          tr.append(users, el('td', 'num', `${g.theirRate}`), el('td', 'num', g.yours ? `${g.yourRate}` : '0'));
          tr.appendChild(cellWith(el('span', `status-pill ${g.status === 'missing' ? 'poor' : 'warning'}`, g.status === 'missing' ? 'Missing' : 'Underused')));
          gb.appendChild(tr);
        });
        gt.append(gh, gb);
        const scroll = el('div', 'table-scroll terms-scroll compare-scroll');
        scroll.appendChild(gt);
        gapsWrap.appendChild(scroll);
      } else if (cmp) {
        gapsWrap.appendChild(el('p', 'panel-empty', 'No gaps: your page already covers the topics most competitors share.'));
      }

      const chipList = (id, items, render) => {
        const ul = $(id);
        ul.innerHTML = '';
        items.forEach((it) => ul.appendChild(el('li', 'place-chip', render(it))));
        ul.closest('.compare-block').hidden = !items.length;
      };
      chipList('compare-entities', cmp ? cmp.entityGaps : [], (e) => `${e.name} (${e.type.toLowerCase()}, ${e.competitors.length} of ${cmp.competitorCount})`);
      chipList('compare-strengths', cmp ? cmp.strengths : [], (s) => `${s.term} (${s.yours})`);
      if (compareContextTerm && cmp) {
        const g = cmp.gaps.find((x) => x.key === compareContextTerm);
        if (g) openCompetitorContext(g);
        else $('compare-context').hidden = true;
      } else {
        $('compare-context').hidden = true;
      }
    }
    function cellWith(node) {
      const td = el('td');
      td.appendChild(node);
      return td;
    }

    function openCompetitorContext(gap) {
      compareContextTerm = gap.key;
      const ok = currentCompetitors.filter((c) => c.source);
      const panel = $('compare-context');
      panel.hidden = false;
      $('compare-context-title').textContent = `How competitors use “${gap.term}”`;
      const list = $('compare-context-list');
      list.innerHTML = '';
      gap.competitors.forEach((ci) => {
        const c = ok[ci];
        const res = C.concordance(c.source, gap.term, { stem: true, limit: 2 });
        res.items.forEach((item) => {
          const li = el('li');
          li.appendChild(el('span', 'context-source', `${c.label} (${hostOf(c.url)}): `));
          appendMarked(li, item);
          list.appendChild(li);
        });
      });
      if (!list.children.length) list.appendChild(el('li', 'panel-empty', 'No example sentences found.'));
    }
    $('btn-close-compare-context').addEventListener('click', () => {
      compareContextTerm = null;
      $('compare-context').hidden = true;
    });

    function appendMarked(li, item) {
      let last = 0;
      item.marks.forEach(([a, b]) => {
        if (a < last) return;
        li.appendChild(document.createTextNode(item.text.slice(last, a)));
        li.appendChild(el('mark', '', item.text.slice(a, b)));
        last = b;
      });
      li.appendChild(document.createTextNode(item.text.slice(last)));
    }

    // --- Shareable links and history ---------------------------------------------
    const HISTORY_KEY = 'keyword-analyser:history:v1';
    const MAX_HISTORY = 12;

    function shareParams() {
      const o = readOptions();
      const p = new URLSearchParams();
      p.set('url', inputUrl.value.trim());
      if (o.target) p.set('target', o.target);
      currentCompetitors.forEach((c) => p.append('vs', c.url));
      if (o.stemWords) p.set('stem', '1');
      if (!o.removeStopwords) p.set('stop', '0');
      if (o.maxKeywords !== 20) p.set('max', String(o.maxKeywords));
      if (o.minPhraseWords !== 1) p.set('minphrase', String(o.minPhraseWords));
      return p;
    }

    function shareUrl() {
      const u = new URL(location.href);
      u.search = shareParams().toString();
      u.hash = '';
      return u.href;
    }

    function updateAddressBar() {
      if (!currentSource || currentSource.kind !== 'url') return;
      try {
        history.replaceState(null, '', `?${shareParams().toString()}`);
      } catch (e) {
        // Some file:// contexts refuse replaceState; the Copy link button still works
      }
    }

    function applyParams(p) {
      if (!p.get('url')) return false;
      selectMode('url');
      inputUrl.value = p.get('url');
      inputTarget.value = p.get('target') || '';
      const vs = p.getAll('vs');
      inputCompetitors.value = vs.join('\n');
      $('compare-details').open = vs.length > 0;
      checkStem.checked = p.get('stem') === '1';
      checkStopwords.checked = p.get('stop') !== '0';
      inputMaxKeywords.value = p.get('max') || '20';
      inputMinPhrase.value = p.get('minphrase') || '1';
      return true;
    }

    function loadHistory() {
      try {
        const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
        return Array.isArray(list) ? list : [];
      } catch (e) {
        return [];
      }
    }

    function saveHistory(results) {
      if (!currentSource || currentSource.kind !== 'url') return;
      const params = shareParams().toString();
      const entry = {
        params,
        url: inputUrl.value.trim(),
        title: results.title || hostOf(inputUrl.value),
        score: results.score.overall,
        competitors: currentCompetitors.length,
        target: results.options.target || '',
        at: new Date().toISOString()
      };
      const list = [entry].concat(loadHistory().filter((h) => h.params !== params)).slice(0, MAX_HISTORY);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
      } catch (e) {
        // Storage can be full or disabled; history is a convenience
      }
      renderHistory();
    }

    function renderHistory() {
      const list = loadHistory();
      const details = $('history-details');
      details.hidden = !list.length;
      $('history-count').textContent = String(list.length);
      const ul = $('history-list');
      ul.innerHTML = '';
      list.forEach((h) => {
        const li = el('li');
        const btn = el('button', 'history-item');
        btn.type = 'button';
        const [band] = scoreBand(h.score);
        btn.append(
          el('span', `history-score ${band}`, String(h.score)),
          el('span', 'history-title', h.title),
          el('span', 'history-meta', [hostOf(h.url), h.target ? `target “${h.target}”` : '', h.competitors ? plural(h.competitors, 'competitor') : '', new Date(h.at).toLocaleDateString()].filter(Boolean).join(', '))
        );
        btn.addEventListener('click', () => {
          applyParams(new URLSearchParams(h.params));
          details.open = false;
          runAnalysis();
        });
        li.appendChild(btn);
        ul.appendChild(li);
      });
    }
    $('btn-clear-history').addEventListener('click', () => {
      try {
        localStorage.removeItem(HISTORY_KEY);
      } catch (e) {
        // ignore
      }
      renderHistory();
      showToast('History cleared');
    });

    btnShare.addEventListener('click', () => {
      navigator.clipboard.writeText(shareUrl()).then(
        () => showToast('Link copied: it re-runs this analysis with the same options', 'success'),
        () => showToast('Clipboard copy failed. Check browser permissions.', 'error')
      );
    });

    // --- Printing ------------------------------------------------------------------
    let printRestore = null;
    window.addEventListener('beforeprint', () => {
      if (!currentResults) return;
      const r = currentResults;
      $('print-title').textContent = `Keyword analysis: ${r.title || r.url}`;
      $('print-meta').textContent = `${r.url}. Analysed ${new Date(r.timestamp).toLocaleString()}. Page score ${r.score.overall}/100.`;
      const outline = $('outline-details');
      printRestore = { outlineOpen: outline.open, view: activeView };
      outline.open = true;
      if (activeView !== 'table') renderTable(termsFor(activeSet));
    });
    window.addEventListener('afterprint', () => {
      if (!printRestore) return;
      $('outline-details').open = printRestore.outlineOpen;
      printRestore = null;
    });
    btnPrint.addEventListener('click', () => window.print());

    // --- Rendering -----------------------------------------------------------
    function renderResults(r) {
      resultsContainer.hidden = false;
      btnCopy.disabled = false;
      btnExport.disabled = false;
      btnPrint.disabled = false;
      btnShare.disabled = !currentSource || currentSource.kind !== 'url';
      btnShare.title = btnShare.disabled ? 'Links can only re-run URL analyses' : '';

      const metricScore = $('metric-score');
      const metricWords = $('metric-words');
      const metricTerms = $('metric-terms');
      const resultsMeta = $('results-meta-tag');
      const footerStatus = $('footer-status-name');
      const footerWords = $('footer-words-stat');
      const footerKeywords = $('footer-keywords-stat');

      const termCount = r.highFrequencyKeywords ? r.highFrequencyKeywords.length : 0;
      if (metricScore) metricScore.textContent = `Score ${r.score.overall}/100`;
      if (metricWords) metricWords.textContent = `${r.stats.wordsProcessed.toLocaleString()} words`;
      if (metricTerms) metricTerms.textContent = `${termCount} terms`;
      if (resultsMeta) resultsMeta.textContent = `${r.stats.wordsProcessed.toLocaleString()} words · Score ${r.score.overall}`;
      if (footerStatus) footerStatus.textContent = 'Complete';
      if (footerWords) footerWords.textContent = `${r.stats.wordsProcessed.toLocaleString()} words`;
      if (footerKeywords) footerKeywords.textContent = `${termCount} terms`;

      if (window.innerWidth <= 900) {
        setViewMode('output');
      }

      renderSummary(r);
      renderComparison();
      renderContent(r);
      renderOnPage(r);
      renderPlacement(r);
      renderTerms();
      renderExtracted(r);
      // Keep an open context panel if its term still exists after re-analysis
      if (context) {
        const term = termsFor(context.set).find((t) => t.key === context.key);
        if (term && context.set === activeSet) openContext(term, context.all);
        else closeContext();
      }
    }

    function scoreBand(score) {
      if (score >= 80) return ['good', 'Good'];
      if (score >= 60) return ['warning', 'Fair'];
      return ['poor', 'Needs work'];
    }

    function renderSummary(r) {
      const s = r.score;
      const source = currentSource || {};
      $('summary-title').textContent = r.title || (source.kind === 'url' ? r.url : 'Pasted text');
      const sourceLine = $('summary-source');
      sourceLine.innerHTML = '';
      if (source.kind === 'url') {
        const a = el('a', 'summary-link', source.url);
        a.href = source.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        sourceLine.appendChild(a);
        const bits = [];
        if (source.via) bits.push(`fetched via ${source.via}`);
        if (r.http) {
          bits.push(`${r.http.status}${r.http.statusText ? ` ${r.http.statusText}` : ''}`);
          if (r.http.redirects.length) bits.push(`after ${plural(r.http.redirects.length, 'redirect')}`);
          if (typeof r.http.timing.ttfbMs === 'number') bits.push(`${r.http.timing.ttfbMs.toLocaleString()} ms`);
        }
        if (bits.length) sourceLine.appendChild(document.createTextNode(` (${bits.join(', ')})`));
      } else {
        sourceLine.textContent = source.label === 'Pasted HTML' ? 'Pasted HTML' : 'Pasted text';
      }

      const [band, label] = scoreBand(s.overall);
      const badge = $('seo-score-badge');
      badge.className = `seo-score-badge ${band}`;
      badge.setAttribute('aria-label', `Page score ${s.overall} out of 100: ${label.toLowerCase()}`);
      $('seo-score-num').textContent = s.overall;
      $('seo-score-label').textContent = label;

      const groups = $('score-groups');
      groups.innerHTML = '';
      const anchors = { content: '#content-card', onPage: '#onpage-card', target: '#placement-card' };
      for (const name of ['content', 'onPage', 'target']) {
        const g = s.groups[name];
        if (g && g.score !== null) {
          const chip = el('a', `score-chip ${scoreBand(g.score)[0]}`);
          chip.href = anchors[name];
          chip.append(el('span', 'score-chip-label', GROUP_LABELS[name]), el('span', 'score-chip-value', String(g.score)));
          groups.appendChild(chip);
        } else {
          const chip = el('span', 'score-chip muted');
          const hint = name === 'onPage' ? 'needs a URL or pasted HTML' : 'add one in the options';
          chip.append(el('span', 'score-chip-label', GROUP_LABELS[name]), el('span', 'score-chip-hint', hint));
          groups.appendChild(chip);
        }
      }

      const st = r.stats;
      $('fact-words').textContent = st.wordsProcessed.toLocaleString();
      $('fact-time').textContent = st.readingMinutes < 1 ? 'Under 1 min' : `${Math.round(st.readingMinutes)} min`;
      const readability = $('fact-readability');
      readability.textContent = String(st.readingScore);
      readability.appendChild(el('span', 'fact-sub', st.readingLevel.toLowerCase()));
      $('fact-grade').textContent = st.gradeLevel.toFixed(1);
      const pi = r.pageIntent;
      const intent = $('fact-intent');
      intent.innerHTML = '';
      intent.appendChild(el('span', `intent-text-${pi.intent}`, capitalise(pi.intent)));
      $('page-intent').textContent = pi.evidence.length ? `Page intent is based on ${pi.evidence.join('; ')}.` : '';
      $('page-intent').hidden = !pi.evidence.length;

      renderRecommendations(s.recommendations);
    }

    function renderRecommendations(recs) {
      const list = $('recommendations-list');
      list.innerHTML = '';
      recs.forEach((rec, i) => {
        const li = el('li', `rec-item rec-${rec.status}`);
        li.hidden = !recsExpanded && i >= RECS_VISIBLE;
        const tag = el('span', `rec-tag rec-tag-${rec.status}`, GROUP_LABELS[rec.group]);
        tag.title = STATUS_TEXT[rec.status];
        li.append(tag, el('span', 'rec-text', rec.text));
        list.appendChild(li);
      });
      $('recommendations-box').hidden = !recs.length;
      const more = $('btn-more-recs');
      const extra = recs.length - RECS_VISIBLE;
      more.hidden = extra <= 0;
      more.textContent = recsExpanded ? 'Show fewer' : `Show ${extra} more`;
      more.setAttribute('aria-expanded', String(recsExpanded));
    }
    $('btn-more-recs').addEventListener('click', () => {
      recsExpanded = !recsExpanded;
      if (currentResults) renderRecommendations(currentResults.score.recommendations);
    });

    function rangeBar(scale, label, status) {
      const span = scale.max - scale.min;
      const wrap = el('div', 'range-wrap');
      const bar = el('div', 'range');
      bar.setAttribute('role', 'img');
      const shown = scale.value > scale.max ? `${scale.max.toLocaleString()}+` : scale.value.toLocaleString();
      bar.setAttribute('aria-label', `${label}: ${shown}${scale.unit}. ${STATUS_TEXT[status]}.`);
      scale.bands.forEach(([from, to, band]) => {
        const seg = el('span', `range-band ${band}`);
        seg.style.width = `${((to - from) / span) * 100}%`;
        bar.appendChild(seg);
      });
      const marker = el('span', 'range-marker');
      marker.style.left = `${clamp(((scale.value - scale.min) / span) * 100, 0, 100)}%`;
      bar.appendChild(marker);
      const ends = el('div', 'range-scale');
      ends.setAttribute('aria-hidden', 'true');
      ends.append(el('span', '', `${scale.min}${scale.unit.trim() === '%' ? '%' : ''}`),
        el('span', '', `${scale.max.toLocaleString()}${scale.unit.trim() === '%' ? '%' : ''}${scale.id === 'depth' ? '+' : ''}`));
      wrap.append(bar, ends);
      return wrap;
    }

    function renderContent(r) {
      const group = r.score.groups.content;
      $('content-score').textContent = group.score === null ? '' : `${group.score}/100`;
      const grid = $('health-grid');
      grid.innerHTML = '';
      for (const c of group.checks) {
        const box = el('div', 'health-metric-box');
        const header = el('div', 'metric-header');
        header.appendChild(el('h3', 'metric-label', c.label));
        if (CONTENT_TARGETS[c.id]) header.appendChild(el('span', 'metric-target', `Target: ${CONTENT_TARGETS[c.id]}`));
        const valueRow = el('div', 'metric-value-line');
        valueRow.append(el('span', `metric-value ${c.status}`, c.value), el('span', `status-pill ${c.status}`, STATUS_TEXT[c.status]));
        box.append(header, valueRow);
        if (c.scale) box.appendChild(rangeBar({ ...c.scale, id: c.id }, c.label, c.status));
        box.appendChild(el('p', 'metric-detail', c.detail));
        grid.appendChild(box);
      }
    }

    function checkItem(c, { showDetail = true } = {}) {
      const li = el('li', `check-item status-${c.status}`);
      const icon = el('span', 'check-status', STATUS_SYMBOL[c.status]);
      icon.setAttribute('role', 'img');
      icon.setAttribute('aria-label', STATUS_TEXT[c.status]);
      const body = el('div', 'check-body');
      const head = el('div', 'check-head');
      head.append(el('span', 'check-label', c.label), el('span', 'check-value', c.value));
      body.appendChild(head);
      if (c.recommendation) body.appendChild(el('p', 'check-rec', c.recommendation));
      // Passing checks keep their explanation in a tooltip to keep the list short
      if (c.status === 'good') li.title = c.detail;
      else if (showDetail && c.detail) body.appendChild(el('p', 'check-detail', c.detail));
      li.append(icon, body);
      return li;
    }

    function renderOnPage(r) {
      const card = $('onpage-card');
      const group = r.score.groups.onPage;
      if (!r.onPage || !group) {
        card.hidden = true;
        return;
      }
      card.hidden = false;
      $('onpage-score').textContent = group.score === null ? '' : `${group.score}/100`;
      const note = $('onpage-note');
      note.textContent = 'The page’s <head> wasn’t available from this source, so title, meta description, robots, canonical and social tags can’t be checked.';
      note.hidden = r.onPage.headAvailable;

      const serp = r.onPage.serp;
      $('serp-url').textContent = serp.displayUrl || 'Pasted HTML (no URL)';
      $('serp-title').textContent = serp.title || '(no title tag)';
      const desc = $('serp-desc');
      desc.classList.toggle('is-fallback', !serp.description);
      desc.textContent = serp.description || serp.fallbackSnippet || '';
      $('serp-note').textContent = !serp.headAvailable
        ? 'Title from the source; the meta description wasn’t available.'
        : serp.description
          ? 'Approximate: search engines may rewrite titles and snippets.'
          : 'No meta description, so search engines will choose a snippet from the page, perhaps like this.';

      const list = $('onpage-checks');
      list.innerHTML = '';
      const order = { poor: 0, warning: 1, good: 2, info: 3, na: 4 };
      group.checks.slice().sort((a, b) => order[a.status] - order[b.status]).forEach((c) => list.appendChild(checkItem(c)));

      const outline = r.onPage.outline;
      $('outline-details').hidden = !outline.length;
      $('outline-summary').textContent = `Heading outline (${outline.length})`;
      const ol = $('outline-list');
      ol.innerHTML = '';
      outline.forEach((h, i) => {
        const li = el('li', `outline-item outline-h${Math.min(h.level, 6)}`);
        const prev = outline[i - 1];
        const skipped = prev && h.level > prev.level + 1;
        if (skipped) li.classList.add('outline-skip');
        li.append(el('span', 'outline-level', `H${h.level}`), el('span', 'outline-text', h.text));
        if (skipped) li.appendChild(el('span', 'visually-hidden', ' (skips a level)'));
        ol.appendChild(li);
      });
    }

    function renderPlacement(r) {
      const card = $('placement-card');
      if (!r.placement) {
        card.hidden = true;
        return;
      }
      card.hidden = false;
      const tg = r.score.groups.target;
      $('target-score').textContent = tg && tg.score !== null ? `${tg.score}/100` : '';
      $('placement-note').textContent = r.target
        ? 'Where your target keyword and the most frequent terms appear on the page.'
        : 'Where the most frequent terms appear on the page. Add a target keyword in the options to check it too.';

      const summary = $('target-summary');
      summary.innerHTML = '';
      const extra = $('target-checks');
      extra.innerHTML = '';
      if (r.target) {
        const t = r.target;
        const parts = [`“${t.term}” is used ${plural(t.uses, 'time')} in the content`];
        if (t.variant) parts.push(`${t.exact} exact, ${t.variant} as variants (${t.variants.slice(0, 3).join(', ')})`);
        parts.push(`${t.density.toFixed(1)}% of all words`);
        summary.appendChild(el('p', 'target-line', `${parts.join(', ')}.`));
        t.checks
          .filter((c) => PLACEMENT_FIELDS.indexOf(c.id) === -1 && c.status !== 'na')
          .forEach((c) => extra.appendChild(checkItem(c, { showDetail: false })));
      }
      extra.hidden = !extra.children.length;

      const table = $('placement-table');
      table.innerHTML = '';
      table.appendChild(el('caption', 'visually-hidden', 'Where each term appears on the page'));
      const thead = el('thead');
      const hr = el('tr');
      const corner = el('th', 'placement-term-col', 'Term');
      corner.scope = 'col';
      hr.appendChild(corner);
      r.placement.columns.forEach((c) => {
        const th = el('th', '', c.label);
        th.scope = 'col';
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      const tbody = el('tbody');
      r.placement.rows.forEach((row) => {
        const tr = el('tr', row.isTarget ? 'is-target' : '');
        const th = el('th', 'placement-term', row.term);
        th.scope = 'row';
        if (row.isTarget) th.appendChild(el('span', 'target-flag', 'target'));
        tr.appendChild(th);
        r.placement.columns.forEach((c) => {
          const v = row.cells[c.id];
          const td = el('td', `match match-${v}`);
          const mark = el('span', 'match-mark', MATCH_SYMBOL[v]);
          mark.setAttribute('aria-hidden', 'true');
          td.append(mark, el('span', 'visually-hidden', MATCH_TEXT[v]));
          td.title = `${c.label}: ${MATCH_TEXT[v]}`;
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.append(thead, tbody);
    }

    // --- Keywords: shared term set, three views, keyword in context -------------
    function termsFor(set) {
      if (!currentResults) return [];
      return {
        frequency: currentResults.highFrequencyKeywords,
        phrase: currentResults.keyPhrases,
        related: currentResults.relatedTerms,
        entities: currentResults.entities || []
      }[set] || [];
    }

    function clusterOf(set, index) {
      const list = currentResults && currentResults.clusters && currentResults.clusters[set];
      return list && index < list.length ? list[index] : -1;
    }

    function clusterColour(c) {
      return c >= 0 && c < 6 ? `var(--cluster-${c + 1})` : 'var(--cluster-none)';
    }

    const segmentButtons = (selector) => Array.from(document.querySelectorAll(selector));
    function pressSegment(buttons, attr, value) {
      buttons.forEach((b) => {
        const on = b.dataset[attr] === value;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
    }
    segmentButtons('[data-set]').forEach((btn) => btn.addEventListener('click', () => {
      activeSet = btn.dataset.set;
      pressSegment(segmentButtons('[data-set]'), 'set', activeSet);
      closeContext();
      renderTerms();
    }));
    segmentButtons('[data-view]').forEach((btn) => btn.addEventListener('click', () => {
      activeView = btn.dataset.view;
      pressSegment(segmentButtons('[data-view]'), 'view', activeView);
      $('view-table').hidden = activeView !== 'table';
      $('view-cloud').hidden = activeView !== 'cloud';
      $('view-graph').hidden = activeView !== 'graph';
      if (activeView === 'graph') graph.show();
      else graph.hide();
      renderTerms();
    }));

    function renderTerms() {
      if (!currentResults) return;
      const r = currentResults;
      $('count-frequency').textContent = r.highFrequencyKeywords.length;
      $('count-phrases').textContent = r.keyPhrases.length;
      $('count-related').textContent = r.relatedTerms.length;
      $('count-entities').textContent = (r.entities || []).length;
      const multiword = r.options.minPhraseWords > 1;
      $('term-set-note').textContent = activeSet === 'frequency' && multiword
        ? `Phrases of ${r.options.minPhraseWords}+ words (set by “Min phrase words”). Select one to see it in context.`
        : SET_NOTES[activeSet];
      const terms = termsFor(activeSet);
      if (activeView === 'table') renderTable(terms);
      else if (activeView === 'cloud') renderCloud(terms);
      const edges = (r.relations && r.relations[activeSet]) || [];
      graph.setData(terms, edges, (r.clusters && r.clusters[activeSet]) || [], checkIntent.checked);
      graph.setSelected(context && context.set === activeSet ? context.key : null);
      renderGraphLegend(terms);
    }

    function spreadSvg(spread) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'spread');
      svg.setAttribute('viewBox', '0 0 120 20');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `First used ${spread.first}% into the text; appears in ${spread.coverage} of 10 sections`);
      const base = document.createElementNS(SVG_NS, 'rect');
      base.setAttribute('class', 'spread-base');
      base.setAttribute('x', '0');
      base.setAttribute('y', '18');
      base.setAttribute('width', '120');
      base.setAttribute('height', '2');
      svg.appendChild(base);
      const max = Math.max(1, ...spread.bins);
      const w = 120 / spread.bins.length;
      spread.bins.forEach((count, i) => {
        if (!count) return;
        const h = Math.max(3, Math.round((Math.sqrt(count) / Math.sqrt(max)) * 18));
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('class', 'spread-bar');
        rect.setAttribute('x', String(i * w));
        rect.setAttribute('y', String(20 - h));
        rect.setAttribute('width', String(Math.max(1.5, w - 0.6)));
        rect.setAttribute('height', String(h));
        svg.appendChild(rect);
      });
      return svg;
    }

    function tableColumns(set) {
      const term = { key: 'term', label: set === 'phrase' ? 'Phrase' : set === 'entities' ? 'Name' : 'Term', sort: (t) => t.word, text: true };
      const spread = { key: 'first', label: 'Where in the text', sort: (t) => t.spread.first, render: (t) => spreadSvg(t.spread), title: 'Sort by first use' };
      if (set === 'entities') {
        return [
          term,
          { key: 'type', label: 'Type (guess)', sort: (t) => t.type, text: true, render: (t) => el('span', `entity-type type-${t.type.toLowerCase()}`, t.type) },
          { key: 'freq', label: 'Mentions', num: true, sort: (t) => t.freq, render: (t) => t.freq.toLocaleString() },
          spread
        ];
      }
      if (set === 'related') {
        return [
          term,
          { key: 'freq', label: 'Near keywords', num: true, sort: (t) => t.freq, render: (t) => t.freq.toLocaleString() },
          { key: 'total', label: 'Total uses', num: true, sort: (t) => t.total, render: (t) => t.total.toLocaleString() },
          { key: 'lift', label: 'Association', num: true, sort: (t) => t.lift, render: (t) => `${t.lift}×` },
          spread
        ];
      }
      const cols = [
        term,
        { key: 'freq', label: 'Count', num: true, sort: (t) => t.freq, render: (t) => t.freq.toLocaleString() },
        { key: 'density', label: 'Density', num: true, sort: (t) => t.density, render: (t) => `${t.density.toFixed(2)}%` }
      ];
      if (set === 'frequency') {
        cols.push({ key: 'tfidf', label: 'TF-IDF', num: true, sort: (t) => (t.tfidf === null ? -1 : t.tfidf), render: (t) => (t.tfidf === null ? '—' : t.tfidf.toFixed(4)) });
      }
      cols.push({ key: 'places', label: 'Appears in', render: placeChips }, spread);
      return cols;
    }

    function placeChips(t) {
      const places = t.places || [];
      if (!places.length) {
        const dash = el('span', 'muted-dash', '—');
        dash.title = 'Not in the title, headings, intro, meta description, URL or alt text';
        return dash;
      }
      const wrap = el('span', 'place-chips');
      places.forEach((p) => wrap.appendChild(el('span', `place-chip${p === 'title' || p === 'h1' ? ' strong' : ''}`, PLACE_LABELS[p])));
      return wrap;
    }

    function renderTable(terms) {
      const table = $('terms-table');
      table.innerHTML = '';
      if (!terms.length) {
        const empty = el('caption', 'panel-empty', activeSet === 'phrase' ? 'No phrase appears more than once.' : activeSet === 'related' ? 'No terms stand out as related; the text may be too short or too uniform.' : 'No terms extracted.');
        table.appendChild(empty);
        return;
      }
      const cols = tableColumns(activeSet);
      const state = sortState[activeSet];
      table.appendChild(el('caption', 'visually-hidden', `${SET_NOTES[activeSet]} Column headers sort the table.`));

      const thead = el('thead');
      const hr = el('tr');
      cols.forEach((c) => {
        const th = el('th', c.num ? 'num' : '');
        th.scope = 'col';
        if (c.sort) {
          if (state.key === c.key) th.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
          const btn = el('button', 'sort-btn', c.label);
          btn.type = 'button';
          if (c.title) btn.title = c.title;
          btn.addEventListener('click', () => {
            if (state.key === c.key) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
            else {
              state.key = c.key;
              state.dir = c.text || c.key === 'first' ? 'asc' : 'desc';
            }
            renderTable(terms);
            table.querySelector(`th[aria-sort] .sort-btn`).focus();
          });
          th.appendChild(btn);
        } else {
          th.appendChild(el('span', 'th-plain', c.label));
        }
        hr.appendChild(th);
      });
      thead.appendChild(hr);

      const indexed = terms.map((t, i) => ({ t, i }));
      if (state.key !== 'rank') {
        const col = cols.find((c) => c.key === state.key) || cols[1];
        const dir = state.dir === 'asc' ? 1 : -1;
        indexed.sort((a, b) => {
          const va = col.sort(a.t);
          const vb = col.sort(b.t);
          const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
          return cmp * dir || a.i - b.i;
        });
      }

      const tbody = el('tbody');
      indexed.forEach(({ t, i }) => {
        const tr = el('tr');
        if (context && context.set === activeSet && context.key === t.key) tr.classList.add('is-selected');
        const th = el('th');
        th.scope = 'row';
        if (i < C.GRAPH_NODE_LIMIT) {
          const c = clusterOf(activeSet, i);
          const dot = el('span', 'cluster-dot');
          dot.style.background = clusterColour(c);
          dot.setAttribute('aria-hidden', 'true');
          dot.title = c >= 0 ? `Topic cluster ${c + 1}` : 'No cluster';
          th.appendChild(dot);
        }
        const btn = el('button', 'term-btn', t.word);
        btn.type = 'button';
        btn.setAttribute('aria-label', `${t.word}: show in context`);
        btn.addEventListener('click', () => openContext(t));
        th.appendChild(btn);
        if (t.forms && t.forms.length > 1) {
          const forms = el('span', 'term-forms', `+${t.forms.length - 1} form${t.forms.length > 2 ? 's' : ''}`);
          forms.title = `Also: ${t.forms.slice(1).join(', ')}`;
          th.appendChild(forms);
        }
        if (checkIntent.checked && t.intent) {
          const label = INTENT_LABELS[t.intent];
          const badge = el('span', `intent-badge intent-${label.toLowerCase()}`, label);
          badge.title = `${capitalise(t.intent)} signal: ${t.intentSignals.join(', ')}`;
          badge.style.marginLeft = '8px';
          th.appendChild(badge);
        }
        tr.appendChild(th);
        cols.slice(1).forEach((c) => {
          const td = el('td', c.num ? 'num' : '');
          const content = c.render(t);
          if (typeof content === 'string') td.textContent = content;
          else td.appendChild(content);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.append(thead, tbody);
    }

    function renderCloud(terms) {
      const cloud = $('term-cloud');
      cloud.innerHTML = '';
      if (!terms.length) {
        cloud.appendChild(el('li', 'panel-empty', 'No terms to show.'));
        return;
      }
      const max = Math.max(...terms.map((t) => t.freq));
      const min = Math.min(...terms.map((t) => t.freq));
      // Alphabetical order, size by count: easier to scan than a ranked list
      terms
        .map((t, i) => ({ t, i }))
        .sort((a, b) => a.t.word.localeCompare(b.t.word))
        .forEach(({ t, i }) => {
          const li = el('li');
          const btn = el('button', 'cloud-term', t.word);
          btn.type = 'button';
          const share = max === min ? 0.5 : (Math.sqrt(t.freq) - Math.sqrt(min)) / (Math.sqrt(max) - Math.sqrt(min));
          btn.style.fontSize = `${Math.round(13 + share * 17)}px`;
          btn.style.fontWeight = share > 0.6 ? '700' : share > 0.3 ? '600' : '500';
          btn.style.color = i < C.GRAPH_NODE_LIMIT && clusterOf(activeSet, i) >= 0 ? clusterColour(clusterOf(activeSet, i)) : 'var(--text-main)';
          btn.setAttribute('aria-label', `${t.word}, ${plural(t.freq, 'use')}: show in context`);
          btn.addEventListener('click', () => openContext(t));
          li.appendChild(btn);
          cloud.appendChild(li);
        });
    }

    function renderGraphLegend(terms) {
      const legend = $('cluster-legend');
      legend.innerHTML = '';
      const clusters = (currentResults.clusters && currentResults.clusters[activeSet]) || [];
      const groups = new Map();
      clusters.forEach((c, i) => {
        if (c < 0) return;
        if (!groups.has(c)) groups.set(c, []);
        groups.get(c).push(terms[i].word);
      });
      const descriptions = [];
      Array.from(groups.keys()).sort((a, b) => a - b).forEach((c) => {
        const words = groups.get(c);
        const li = el('li');
        const sw = el('span', 'cluster-swatch');
        sw.style.background = clusterColour(c);
        sw.setAttribute('aria-hidden', 'true');
        li.append(sw, document.createTextNode(`${words.slice(0, 3).join(', ')}${words.length > 3 ? ` +${words.length - 3}` : ''}`));
        legend.appendChild(li);
        descriptions.push(`topic ${c + 1}: ${words.join(', ')}`);
      });
      if (!groups.size) legend.appendChild(el('li', '', 'No topic clusters: too few terms share sentences.'));
      const shown = Math.min(terms.length, C.GRAPH_NODE_LIMIT);
      const edges = (currentResults.relations && currentResults.relations[activeSet]) || [];
      $('graph-canvas').setAttribute('aria-label', `Graph of ${shown} terms and ${edges.length} links`);
      $('graph-summary').textContent = groups.size
        ? `Terms grouped by the sentences they share. ${descriptions.join('. ')}. The table view lists the same terms.`
        : 'The table view lists the same terms.';
    }

    function openContext(term, showAll = false) {
      if (!currentSource || !currentResults) return;
      context = { set: activeSet, key: term.key, word: term.word, all: showAll };
      const result = C.concordance(currentSource, term.word, {
        stem: activeSet !== 'entities' && currentResults.options.stemWords,
        also: term.also,
        limit: showAll ? 200 : 8
      });
      const panel = $('context-panel');
      panel.hidden = false;
      const title = $('context-title');
      title.textContent = `“${term.word}” in context`;
      title.appendChild(el('span', 'context-count', `${plural(result.total, 'use')} in ${plural(result.sentences, 'sentence')}`));
      const list = $('context-list');
      list.innerHTML = '';
      if (!result.items.length) list.appendChild(el('li', 'panel-empty', 'No matching sentences found.'));
      result.items.forEach((item) => {
        const li = el('li');
        appendMarked(li, item);
        list.appendChild(li);
      });
      const more = $('btn-more-context');
      more.hidden = showAll || result.sentences <= result.items.length;
      more.textContent = `Show all ${plural(result.sentences, 'sentence')}`;
      document.querySelectorAll('#terms-table tbody tr').forEach((tr) => {
        const btn = tr.querySelector('.term-btn');
        tr.classList.toggle('is-selected', !!btn && btn.textContent === term.word);
      });
      graph.setSelected(term.key);
    }

    function closeContext() {
      context = null;
      $('context-panel').hidden = true;
      document.querySelectorAll('#terms-table tr.is-selected').forEach((tr) => tr.classList.remove('is-selected'));
      graph.setSelected(null);
    }
    $('btn-close-context').addEventListener('click', closeContext);
    $('btn-more-context').addEventListener('click', () => {
      if (!context) return;
      const term = termsFor(context.set).find((t) => t.key === context.key);
      if (term) openContext(term, true);
    });

    // --- What was analysed -----------------------------------------------------
    function renderExtracted(r) {
      const card = $('extracted-card');
      card.hidden = !currentSource;
      if (!currentSource) return;
      const st = r.stats;
      $('stat-words').textContent = st.wordsProcessed.toLocaleString();
      $('stat-unique').textContent = st.uniqueWords.toLocaleString();
      $('stat-sentences').textContent = st.sentenceCount.toLocaleString();
      $('stat-sentence-length').textContent = `${st.avgSentenceLength} words`;
      $('stat-wordlen').textContent = `${st.avgWordLength.toFixed(1)} letters`;
      $('stat-share').textContent = st.pageWords ? `${Math.min(100, Math.round((st.wordsProcessed / st.pageWords) * 100))}%` : '—';
      $('stat-time').textContent = `${st.extractionTime.toFixed(2)}s`;
      const h = r.http;
      $('stat-http-row').hidden = !h;
      if (h) {
        $('stat-status').textContent = `${h.status}${h.statusText ? ` ${h.statusText}` : ''}`;
        $('stat-ttfb').textContent = typeof h.timing.ttfbMs === 'number' ? `${h.timing.ttfbMs.toLocaleString()} ms` : '—';
        $('stat-size').textContent = `${Math.round(h.bytes / 1024).toLocaleString()} KB${h.truncated ? ' (cut off)' : ''}`;
        $('stat-transfer').textContent = h.transferBytes ? `${Math.round(h.transferBytes / 1024).toLocaleString()} KB` : '—';
        $('stat-final').textContent = h.finalUrl;
      }
      $('extracted-summary').textContent = `(${plural(currentSource.blocks.length, 'block')})`;
      if ($('extracted-details').open) fillExtracted();
    }

    function fillExtracted() {
      if (extractedRendered || !currentSource) return;
      const body = $('extracted-body');
      body.innerHTML = '';
      const limit = 3000;
      let list = null;
      currentSource.blocks.slice(0, limit).forEach((b) => {
        if (b.type === 'list') {
          if (!list) {
            list = el('ul', 'extracted-list');
            body.appendChild(list);
          }
          list.appendChild(el('li', '', b.text));
          return;
        }
        list = null;
        if (b.type === 'heading') {
          const level = b.level || 2;
          const h = el(level <= 1 ? 'h3' : level === 2 ? 'h4' : 'h5', 'extracted-heading');
          h.append(el('span', 'extracted-level', b.level ? `H${b.level}` : 'Heading'), document.createTextNode(` ${b.text}`));
          body.appendChild(h);
        } else {
          body.appendChild(el('p', b.type === 'cell' ? 'extracted-cell' : '', b.text));
        }
      });
      if (currentSource.blocks.length > limit) {
        body.appendChild(el('p', 'extracted-more', `Showing the first ${limit.toLocaleString()} of ${currentSource.blocks.length.toLocaleString()} blocks.`));
      }
      extractedRendered = true;
    }
    $('extracted-details').addEventListener('toggle', (e) => {
      if (e.target.open) fillExtracted();
    });

    // --- Exports ---------------------------------------------------------------
    const csvCell = (s) => {
      const str = String(s);
      return `"${(/^[=+\-@]/.test(str) ? `'${str}` : str).replace(/"/g, '""')}"`;
    };
    const num = (v, digits) => (typeof v === 'number' ? v.toFixed(digits) : '');

    function exportCSV() {
      if (!currentResults) return;
      const r = currentResults;
      const rows = ['Category,Keyword,Frequency,Density,TF-IDF,Intent signal,Appears in,First use (%)'];
      const row = (cat, kw) => `${cat},${csvCell(kw.word)},${kw.freq},${num(kw.density, 4)},${num(kw.tfidf, 6)},${kw.intent || ''},${csvCell((kw.places || []).map((p) => PLACE_LABELS[p]).join('; '))},${kw.spread ? kw.spread.first : ''}`;
      r.highFrequencyKeywords.forEach((kw) => rows.push(row('High-Frequency', kw)));
      r.keyPhrases.forEach((kw) => rows.push(row('Key Phrase', kw)));
      r.relatedTerms.forEach((kw) => rows.push(row('Related', kw)));
      (r.entities || []).forEach((kw) => rows.push(row(`Entity (${kw.type})`, kw)));
      if (currentComparison) {
        currentComparison.gaps.forEach((g) => rows.push(`Competitor gap (${g.status}),${csvCell(g.term)},${g.yours},,,,${csvCell(`used by ${g.competitors.length} of ${currentComparison.competitorCount}; ${g.theirRate} per 1,000 words`)},`));
      }
      downloadFile(`keyword-analysis-${Date.now()}.csv`, `\uFEFF${rows.join('\n')}\n`, 'text/csv;charset=utf-8');
      showToast('Exported CSV file', 'success');
    }

    function exportJSON() {
      if (!currentResults) return;
      const payload = { ...currentResults };
      if (currentComparison) {
        payload.comparison = {
          ...currentComparison,
          competitors: currentCompetitors.map((c) => ({ label: c.label, url: c.url, error: c.error || null }))
        };
      }
      downloadFile(`keyword-analysis-${Date.now()}.json`, JSON.stringify(payload, null, 2), 'application/json');
      showToast('Exported JSON file', 'success');
    }

    function copyMarkdownReport() {
      if (!currentResults) return;
      const r = currentResults;
      const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
      const groupText = ['content', 'onPage', 'target']
        .filter((g) => r.score.groups[g] && r.score.groups[g].score !== null)
        .map((g) => `${GROUP_LABELS[g]} ${r.score.groups[g].score}`)
        .join(', ');
      let md = '# Keyword Analysis Report\n\n';
      md += `- **Source:** ${r.url}${r.via ? ` (fetched via ${r.via})` : ''}\n`;
      if (r.title) md += `- **Page title:** ${r.title}\n`;
      md += `- **Analysed:** ${new Date(r.timestamp).toLocaleString()}\n`;
      md += `- **Page score:** ${r.score.overall}/100 (${groupText})\n`;
      md += `- **Page intent:** ${capitalise(r.pageIntent.intent)}${r.pageIntent.evidence.length ? `, based on ${r.pageIntent.evidence.join('; ')}` : ''}\n`;
      md += `- **Words:** ${r.stats.wordsProcessed.toLocaleString()} (about ${Math.max(1, Math.round(r.stats.readingMinutes))} min to read)\n`;
      md += `- **Readability:** ${r.stats.readingLevel} (Flesch ${r.stats.readingScore}, grade ${r.stats.gradeLevel})\n\n`;

      md += '## What to fix first\n';
      if (r.score.recommendations.length) r.score.recommendations.forEach((rec, i) => { md += `${i + 1}. **${GROUP_LABELS[rec.group]}:** ${rec.text}\n`; });
      else md += 'No issues found.\n';

      if (r.score.groups.onPage) {
        md += '\n## On-page checks\n| Check | Result | Value |\n|---|---|---|\n';
        r.score.groups.onPage.checks.forEach((c) => { md += `| ${cell(c.label)} | ${STATUS_TEXT[c.status]} | ${cell(c.value)} |\n`; });
      }
      if (r.placement) {
        md += `\n## Keyword placement\n| Term | ${r.placement.columns.map((c) => c.label).join(' | ')} |\n|---|${r.placement.columns.map(() => '---').join('|')}|\n`;
        r.placement.rows.forEach((row) => {
          md += `| ${cell(row.term)}${row.isTarget ? ' (target)' : ''} | ${r.placement.columns.map((c) => MATCH_TEXT[row.cells[c.id]]).join(' | ')} |\n`;
        });
      }
      if (r.target) md += `\nTarget keyword “${r.target.term}”: ${r.target.uses} uses in the content (${r.target.density.toFixed(1)}% of words).\n`;

      md += '\n## Top keywords\n| Keyword | Count | Density | Appears in |\n|---|---|---|---|\n';
      r.highFrequencyKeywords.slice(0, 15).forEach((k) => {
        md += `| ${cell(k.word)} | ${k.freq} | ${k.density.toFixed(2)}% | ${(k.places || []).map((p) => PLACE_LABELS[p]).join(', ') || '—'} |\n`;
      });
      md += '\n## Key phrases\n';
      if (r.keyPhrases.length) {
        md += '| Phrase | Count |\n|---|---|\n';
        r.keyPhrases.slice(0, 10).forEach((k) => { md += `| ${cell(k.word)} | ${k.freq} |\n`; });
      } else {
        md += 'No phrase appears more than once.\n';
      }
      if (currentComparison) {
        const cmp = currentComparison;
        md += `\n## Competitor comparison\n| Page | Words | Score | Readability | Intent |\n|---|---|---|---|---|\n`;
        cmp.pages.forEach((p) => { md += `| ${cell(p.label === 'Your page' ? 'Your page' : `${p.label} (${hostOf(p.url)})`)} | ${p.words} | ${p.score} | ${p.readability} | ${p.intent} |\n`; });
        if (cmp.gaps.length) {
          md += `\nTopics most competitors cover that your page doesn’t:\n`;
          cmp.gaps.forEach((g) => { md += `- **${g.term}**: ${g.status}, used by ${g.competitors.length} of ${cmp.competitorCount} (${g.theirRate} per 1,000 words)\n`; });
        }
        if (cmp.entityGaps.length) md += `\nNames competitors mention that you don’t: ${cmp.entityGaps.map((e) => e.name).join(', ')}\n`;
      }
      if ((r.entities || []).length) {
        md += `\n## Entities\n${r.entities.slice(0, 20).map((e) => `${e.word} (${e.type.toLowerCase()}, ${e.freq})`).join(', ')}\n`;
      }
      md += '\n## Related terms\n';
      md += r.relatedTerms.length
        ? `${r.relatedTerms.slice(0, 15).map((k) => `\`${k.word}\` (${k.freq}, ${k.lift}×)`).join(', ')}\n`
        : 'None stood out.\n';

      navigator.clipboard.writeText(md).then(
        () => showToast('Report copied to clipboard as Markdown', 'success'),
        () => showToast('Clipboard copy failed. Check browser permissions.', 'error')
      );
    }

    function downloadFile(filename, content, mimeType) {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // --- Start-up: recent analyses, and run a shared link straight away ------------
    renderHistory();
    if (applyParams(new URLSearchParams(location.search))) runAnalysis();
  }

  function setup() {
    const root = document.getElementById('keyword-analyser-studio') || document.getElementById('workspace') || document.getElementById('main') || document.querySelector('.container');
    if (!root) return;
    if (root.dataset.initialized === 'true') return;
    root.dataset.initialized = 'true';
    initApp();
  }

  document.addEventListener('astro:page-load', setup);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
  else setup();
})();
