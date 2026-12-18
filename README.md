# On-Page Keyword Analysis

A standalone TypeScript studio for on-page SEO auditing, client-side natural language processing, term co-occurrence graph visualisation, search intent classification, and competitor content benchmarking.

All linguistic processing—tokenisation, Porter2 stemming, Zipf-scaled TF-IDF, readability scoring, MATTR lexical diversity, co-occurrence clustering, and keyword placement checks—runs **100% client-side in the browser** with no external AI/SEO API keys required. A same-origin, SSRF-hardened proxy (`/api/fetch-page`) is included for fetching public webpage HTML alongside HTTP response status, redirect chains, headers, and TTFB timing.

---

## Screenshots

### Studio Overview, SEO Score & Priority Fixes
![Studio Overview and SEO Score Summary](docs/screenshots/overview-summary.png)

### On-Page Checks & Search Result (SERP) Preview
![On-Page Checks and SERP Preview](docs/screenshots/on-page-serp-checks.png)

### Heading Outline & Target Keyword Placement Matrix
![Heading Outline and Target Keyword Placement Matrix](docs/screenshots/keyword-placement.png)

### Interactive Co-Occurrence Network & Topic Clusters
![Interactive Co-Occurrence Graph and Topic Clusters](docs/screenshots/cooccurrence-graph.png)

### Keyword Frequency Table & Sentence Concordance
![Keywords Table and Sentence Context Concordance](docs/screenshots/keywords-concordance.png)

---

## Architecture Overview

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ Browser (index.html + src/main.ts + src/app.ts + src/styles.css)         │
│  ├── Input Modes: Public Webpage URL (+ Competitors) │ Pasted HTML / Text │
│  ├── Pure NLP & SEO Engine (src/core.ts + src/wordfreq-en.ts)            │
│  ├── Interactive HTML5 Canvas Force-Directed Graph (ForceGraph)           │
│  └── Exports: CSV (UTF-8 BOM), JSON, Markdown, Share URL, Print/PDF       │
└───────────────────────────────┬───────────────────────────────────────────┘
                                │ GET /api/fetch-page?url=...
                                ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Same-Origin SSRF-Hardened Fetcher (netlify/lib/page-proxy.ts)             │
│  ├── Vite Dev & Preview Middleware (vite.config.ts)                       │
│  ├── Netlify Function (/api/fetch-page -> netlify/functions/fetch-page.mts)│
│  └── Standalone Node Production Server (server.mjs)                       │
└───────────────────────────────────────────────────────────────────────────┘
```

### Fetching Strategy & Fallbacks (`src/app.ts`)
1. **Primary (`GET /api/fetch-page`)**: Used when served over `http:` or `https:` to retrieve raw HTML, status codes, redirect hops, selected response headers, and `ttfbMs`/`totalMs` timings. Non-availability falls through only if the endpoint is absent (`ProxyUnavailable`); upstream `4xx`/`5xx` or SSRF rejections are surfaced directly.
2. **Client-Side Fallbacks** *(only when `/api/fetch-page` is not deployed, e.g., static hosting or `file://`)*:
   - **Wikipedia Action API** (`/w/api.php?action=parse`) and **Wikipedia REST API** (`/api/rest_v1/page/html/...`) for `*.wikipedia.org` URLs.
   - **Public CORS Proxies** (`api.allorigins.win`, `api.codetabs.com`, `corsproxy.io`) with bot-block detection (`looksBlocked`).

---

## NLP & SEO Engine (`src/core.ts`)

### Linguistic Processing
- **Tokenisation & Stop-Word Filtering**: Splits sentences and words while preserving internal apostrophes for contractions, with configurable stop-word removal (`STOP_WORDS`).
- **Porter2 Stemming**: Implements the Snowball English v3.1.1 Porter2 algorithm (`porter2`) with memoised caching (`stemCache`) to optionally group morphological variants (`Group word forms`).
- **Zipf-Bucketed TF-IDF**: Computes `IDF = 9 - Zipf` against an embedded 19,846-word English frequency lexicon (`src/wordfreq-en.ts`, derived from Speer `wordfreq`, CC BY-SA 4.0) to highlight domain-specific terms over common background vocabulary.
- **Readability & Lexical Diversity**:
  - **Flesch Reading Ease & US Grade Level** (`analyzeReadingLevel`) calculated on paragraph copy (excluding headings and tables), flagging sentences over 25 words (`LONG_SENTENCE_WORDS`) and estimating reading time at 238 WPM.
  - **MATTR (Moving-Average Type-Token Ratio)** (`movingTTR`, 50-word sliding window) to detect repetitive prose independent of document length.
- **Search Intent Classification**: Matches terms and structural page cues against `INTENT_PATTERNS` across four categories: `transactional`, `commercial`, `navigational`, and `informational`.

### Co-Occurrence Graph & Clustering
- Selects up to `GRAPH_NODE_LIMIT = 26` top terms and links pairs co-occurring within the same sentences.
- Runs deterministic **weighted label propagation** (`clusterNodes`, up to 25 iterations) to assign topic clusters without non-deterministic layout colour drift.
- Renders an interactive HTML5 Canvas force-directed graph (`ForceGraph` in `src/app.ts`) supporting hover tooltips, node selection for sentence concordance (`concordance`), drag-to-pin, and double-click/double-tap to unpin.

### Weighted Page Score & Benchmarks
Overall page scores combine three weighted check groups (`GROUP_WEIGHTS`):
- **Content (`40%`)**: Readability (`good >= 50`, `warning >= 30`), word depth (`good >= 600`, `warning >= 300`), lexical diversity (`MATTR >= 0.78`), and peak term density / stuffing guard (`warning >= 4%`, `poor > 6%`).
- **On-Page (`35%`)**: HTML `<title>` length (`30–60` chars), meta description length (`70–160` chars), H1/heading outline hierarchy, canonical/robots/social meta tags, and image `alt` coverage (`altMissing <= 20%`).
- **Target Keyword (`25%`)**: Evaluates exact, stemmed variant, and partial word presence across 7 structural zones (`Title`, `Meta description`, `URL`, `H1`, `Subheadings`, `First 100 words`, and `Image alt text`).

### Competitor Comparison (`compareSources`)
Analyses multiple competitor URLs alongside the primary page to compute cross-corpus TF-IDF distinctive terms, surface **missing or underused topic gaps** with competitor sentence examples, identify unmentioned named entities, and highlight unique topical strengths.

---

## SSRF-Hardened Page Proxy (`netlify/lib/page-proxy.ts`)

The server-side fetcher enforces strict protections against SSRF and open-proxy abuse:
- **Scheme & Port Allowlist**: Accepts only `http:`/`https:` on ports `80` and `443`, rejecting embedded credentials and hostnames such as `localhost`, `*.local`, `*.internal`, or single-label hosts.
- **Connect-Time DNS Pinning (`guardedLookup`)**: Uses a custom `dns.lookup` callback checked against `net.BlockList` for private, loopback, link-local/cloud metadata (`169.254.0.0/16`), CGNAT (`100.64.0.0/10`), multicast, reserved IPv4, IPv6 unique-local/link-local, and `::ffff:` IPv4-mapped ranges—mitigating DNS rebinding across up to 5 validated redirect hops.
- **Abuse & Payload Controls**:
  - `GET` requests only; rejects cross-site browser requests via `Sec-Fetch-Site`.
  - Text/markup `Content-Type` enforcement (`text/*`, `application/xhtml+xml`, `xml`, `json`, `ld+json`).
  - `15s` request budget, `4 MB` decompressed body cap (defusing compression bombs), and `5.5 MB` JSON response cap for Netlify Functions.
  - Rate-limited to `60` requests per `60s` per IP/domain in [fetch-page.mts](netlify/functions/fetch-page.mts).

---

## Getting Started

### Prerequisites
- **Node.js 18+** (tested on Node 22)
- **npm**

### Local Development
```bash
npm install
npm run dev
```
Starts the Vite dev server (default `http://localhost:5173`) with the local `/api/fetch-page` middleware automatically mounted via `vite.config.ts`.

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server with local `/api/fetch-page` proxy |
| `npm run build` | Run `tsc --noEmit` and build production assets into `dist/` |
| `npm run preview` | Serve the `dist/` production build with local `/api/fetch-page` proxy |
| `npm start` | Run the standalone Node production server (`server.mjs`, default port `8765`) |
| `npm run typecheck` | Run TypeScript type-checking (`tsc --noEmit`) |

---

## Deployment

### Netlify
`netlify.toml` configures the build command (`npm run build`), static publish directory (`dist`), `esbuild`-bundled function (`netlify/functions/fetch-page.mts` exposed at `/api/fetch-page`), and security response headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`) with no environment variables required.

### Standalone Node.js
```bash
npm install
npm run build
PORT=8765 npm start
```
`server.mjs` serves static assets from `dist/` and routes `GET /api/fetch-page` through `netlify/lib/page-proxy.ts` via `tsx/esm/api`.

---

## Project Structure

```text
.
├── index.html                        # Studio HTML shell, panels, SERP preview, and About modal
├── netlify.toml                      # Netlify build, functions, and security header config
├── package.json                      # Scripts and dependencies (@netlify/functions, Vite, TypeScript, tsx)
├── server.mjs                        # Standalone Node HTTP server for dist/ + /api/fetch-page
├── tsconfig.json                     # TypeScript configuration
├── vite.config.ts                    # Vite config + /api/fetch-page dev/preview middleware
├── docs/
│   └── screenshots/                  # Application screenshots referenced in README
├── netlify/
│   ├── functions/
│   │   └── fetch-page.mts            # Netlify Function exposing GET /api/fetch-page
│   └── lib/
│       └── page-proxy.ts             # SSRF-hardened page fetcher and HTTP handler
└── src/
    ├── main.ts                       # TypeScript entrypoint and About dialog wiring
    ├── app.ts                        # UI controller, URL fetching, ForceGraph canvas, exports
    ├── core.ts                       # Pure NLP, readability, intent, SEO scoring, and gap engine
    ├── wordfreq-en.ts                # Zipf-bucketed English word-frequency corpus (19,846 words)
    ├── types.ts                      # Shared TypeScript interfaces and global declarations
    └── styles.css                    # Dark studio stylesheet + print report styles
```

## License & Attributions
- Background word-frequency data in `src/wordfreq-en.ts` is derived from Robyn Speer's `wordfreq` corpus (CC BY-SA 4.0, [doi:10.5281/zenodo.7199437](https://doi.org/10.5281/zenodo.7199437)).
