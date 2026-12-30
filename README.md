# On-Page Keyword Analysis

A modular TypeScript studio for on-page SEO auditing, client-side natural language processing, **interactive D3 knowledge/topic graph visualisation**, search intent classification, readability scoring, and competitor content gap benchmarking.

All linguistic analysis—tokenisation, Porter2 stemming, Zipf-scaled TF-IDF, readability, MATTR lexical diversity, Ochiai/cosine term association, deterministic Louvain modularity clustering, keyword placement, and concordance—runs **100% client-side in the browser** with zero external SEO/AI API keys. Public webpage fetching is handled exclusively by a same-origin, SSRF-hardened proxy (`/api/fetch-page`) backed by a shared Node adapter (`netlify/lib/node-adapter.ts`) for Vite dev/preview, standalone Node hosting, and Netlify Functions.

---

## Screenshots

### Interactive Knowledge Graph & Topic Clusters (D3 Force + Louvain)
Topics are automatically discovered using deterministic **Louvain modularity clustering** over Ochiai/cosine sentence co-occurrence strengths and rendered inside convex-hull topic outlines (`d3-polygon`). Includes live term search, term-count cap (`10–60`), link-strength threshold slider, zoom/pan, drag-to-pin, keyboard navigation, fullscreen expansion, and PNG export.

![Inline D3 Knowledge Graph showing 30 terms, 71 links, and 3 topic clusters on MDN HTTP Caching](docs/screenshots/cooccurrence-graph.png)

*Expanded fullscreen view analysing the repository's `tests/fixtures/article.html` sample (20 terms, 21 links, and 5 distinct topic clusters):*

![Expanded Fullscreen Knowledge Graph with 5 Louvain topic clusters](docs/screenshots/knowledge-graph-expanded.png)

### Studio Overview, SEO Score & Priority Fixes
Split view combining URL or pasted HTML/text input, optional competitor URLs, target & secondary keywords, circular overall score gauge, group score bars, summary facts, and prioritised **What to fix first** recommendations.

![Studio Overview and SEO Score Summary](docs/screenshots/overview-summary.png)

### Competitor Gap Benchmarking & Content Checks
Cross-corpus comparison highlights topics competitors cover that your page misses or underuses (with median vs. your page rates per 1,000 words), unique strengths, and **Content checks** (`Readability`, `Depth`, `Word variety`, `Keyword repetition`).

![Competitor Comparison Gaps and Content Checks](docs/screenshots/competitor-gaps.png)

### On-Page Checks & Search Result (SERP) Preview
Live search snippet preview paired with technical checks covering title tag length, meta description, canonical/robots/Open Graph tags, structured data (JSON-LD validation), heading outline hierarchy, image `alt` coverage, and HTTP response diagnostics (`status`, `HTTPS`, `TTFB`, compression).

![On-Page Checks and SERP Preview](docs/screenshots/on-page-serp-checks.png)

### Target & Secondary Keyword Placement Matrix
Tracks exact matches, stemmed variants, and partial word presence across 7 structural zones (`Title`, `Meta description`, `URL`, `H1`, `Subheadings`, `First 100 words`, and `Image alt text`). Secondary keywords are tracked without affecting the target keyword score.

![Target and Secondary Keyword Placement Matrix](docs/screenshots/keyword-placement.png)

### Keywords Table, Sparklines & Sentence Concordance
Searchable, sortable keyword table displaying frequency, density, Zipf TF-IDF, `Appears in` location chips, inline text-spread sparklines, filtered CSV export (`Download view (CSV)`), and clickable **in-context sentence concordance**.

![Keywords Table and Sentence Concordance](docs/screenshots/keywords-concordance.png)

### Extracted Source Text & Diagnostics
Displays extracted word/sentence/character stats, share of page text, processing time, and expandable extracted blocks with optional long-sentence highlighting (`> 25 words`) and active term highlighting.

![Extracted Source Text with highlighted keywords and long sentence option](docs/screenshots/source-text.png)

---

## Architecture

The codebase is organised into four cleanly separated layers:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ UI Layer (src/ui/ + src/styles/ + index.html)                           │
│  ├── Input, validation, history, prefs & URL state                      │
│  ├── Section renderers: summary, score, checks, compare, terms, source  │
│  ├── D3 Knowledge Graph (src/ui/graph/: model, layout, renderer, view)  │
│  └── Exports: CSV, JSON, Markdown, shareable URL, PNG graph, Print/PDF  │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ pure calls (no DOM in core)
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Analysis Engine (src/core/ + src/wordfreq-en.ts)                        │
│  ├── Extract: HTML (injectable DOMParser) & plain text                  │
│  ├── Text: tokenisation, Porter2 stemmer, readability & MATTR           │
│  ├── Stats: frequency, phrases, related terms, entities, TF-IDF         │
│  ├── Knowledge Graph: Ochiai co-occurrence + Louvain clustering         │
│  ├── Checks & Scoring: content (40%), on-page (35%), target (25%)       │
│  └── Competitor comparison & sentence concordance                       │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ GET /api/fetch-page?url=...
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Same-Origin SSRF-Hardened Fetcher (netlify/lib/page-proxy.ts)           │
│  ├── netlify/lib/node-adapter.ts (Node HTTP ↔ Web Request/Response)     │
│  ├── Vite dev/preview middleware (vite.config.ts)                       │
│  ├── Standalone Node server (server.mjs)                                │
│  └── Netlify Function (netlify/functions/fetch-page.mts)                │
└─────────────────────────────────────────────────────────────────────────┘
```

### Same-Origin Fetching (`src/ui/fetch.ts`)
URL fetches go **exclusively** through `/api/fetch-page` (configured via `<meta name="keyword-analyser-proxy">`). Third-party public CORS proxies and Wikipedia fallback APIs are intentionally absent so upstream errors, `404` responses, and SSRF rejections are reported directly and never silently retried elsewhere. When running without a backend (e.g., static hosting or an offline environment), use the **Paste text or HTML** tab.

---

## Knowledge Graph & Topic Clustering

Implemented across [`src/core/graph.ts`](src/core/graph.ts) and [`src/ui/graph/`](src/ui/graph/):

1. **Sentence Co-Occurrence (`termPairs`, `entityPairs`)**: Counts how many sentences each top term (default `30`, configurable `10–60` via `GRAPH_NODES`) appears in and how many sentences each pair shares.
2. **Association Weighting (`associations`)**: Uses the **Ochiai / cosine coefficient** so ubiquitous terms don't dominate every edge:
   $$\text{strength}(A, B) = \frac{\text{shared sentences}}{\sqrt{\text{sentences}(A) \times \text{sentences}(B)}}$$
   Pairs require at least `MIN_SHARED = 2` shared sentences when the graph is dense enough (falling back to `1` for sparser phrase/entity lists).
3. **Readable Edge Pruning (`strongestLinks`)**: Retains each term's top `LINKS_PER_TERM = 3` strongest links (symmetric).
4. **Deterministic Louvain Clustering (`louvain`)**: Optimises modularity iteratively in fixed index order (ties go to the lower community ID), guaranteeing reproducible topic assignments for the same text.
5. **Topic Naming (`topicName`)**: Ranks members inside each cluster by internal edge strength weighted by `√sentences` and selects up to 3 non-overlapping representative terms (capped around `MAX_NAME_LENGTH = 36` characters).
6. **D3 Layout & Canvas Renderer (`src/ui/graph/`)**:
   - **Layout (`layout.ts`)**: `d3-force` with link distance scaled by inverse strength, many-body charge, collision avoidance, elliptical topic anchors shaped to the canvas aspect ratio, and deterministic golden-angle spiral seeding (`STATIC_TICKS = 300` when `prefers-reduced-motion` is enabled).
   - **Scene (`model.ts`)**: Preserves positions and pins across re-analyses by term `key` so adjusting options doesn't scramble the graph.
   - **Renderer (`renderer.ts`)**: Draws `d3-polygon` convex hulls per topic, curved links, nodes sized by square-root frequency, and screen-space collision-avoiding labels that remain legible at every zoom level.
   - **Interaction (`GraphView.ts`)**: `d3-zoom` (pinch / `⌘`/`Ctrl`+scroll inline; full gestures when expanded), `d3-drag` node pinning, hover/keyboard neighbourhood highlighting, live term search, topic isolation from the legend, link-strength slider, and PNG export with caption. Term lookup and arrow-key movement live in `find.ts`, tooltip and screen-reader wording in `describe.ts`, and the legend, counts and text alternative in `side.ts`.

---

## Checks, Scoring & NLP Details

- **Group Weights (`src/core/scoring.ts`)**:
  - **Content (`40%`)**: Flesch Reading Ease (`good ≥ 50`, `warning ≥ 30`), word depth, 50-word sliding-window **MATTR** (`movingTTR`), and peak single-term repetition / stuffing.
  - **On-Page (`35%`)**: `<title>` and meta description length, canonical/robots/Open Graph checks, JSON-LD validation, heading outline hierarchy (flags skipped levels such as `H2 → H4`), image `alt` coverage (ignoring decorative/spacer images), and HTTP checks when fetched via `/api/fetch-page`.
  - **Target Keyword (`25%`)**: Scores the target keyword across the 7 placement zones plus content usage, density, and intent alignment. Secondary keywords (`MAX_SECONDARY`) appear in the placement matrix and exports without affecting the score.
- **Recommendations**: Up to `MAX_RECOMMENDATIONS = 8` actionable items sorted by severity (`poor → warning`) then weight.
- **Porter2 Stemmer (`src/core/text/porter2.ts`)**: Snowball English v3.1.1 implementation for optional morphological grouping and variant matching.
- **Zipf Background Lexicon (`src/wordfreq-en.ts`)**: Embedded 19,846-word English frequency table derived from Robyn Speer's `wordfreq` corpus (CC BY-SA 4.0) for Zipf-scaled TF-IDF.

---

## SSRF-Hardened Page Proxy (`netlify/lib/page-proxy.ts`)

- Allows only `http:`/`https:` on standard ports (`80`, `443`); blocks embedded credentials, `localhost`, `*.localhost`, `*.local`, `*.internal`, and single-label hostnames.
- Checks IP literals and DNS answers **at connect time** (`guardedLookup`) against `net.BlockList` covering private, loopback, CGNAT, link-local/cloud metadata (`169.254.0.0/16`), multicast, reserved IPv4, unique-local/link-local IPv6, and `::ffff:` IPv4-mapped addresses across every redirect hop (up to 5 redirects).
- `GET` only; rejects cross-site browser requests (`Sec-Fetch-Site`), enforces text/HTML/JSON/XML content types, caps decompressed bodies, handles charset decoding (`Content-Type` / `<meta charset>` / BOM), and returns structured `ProxyPage` JSON including status, redirects, selected headers, and `ttfbMs`/`totalMs` timings.
- Rate-limited in [`netlify/functions/fetch-page.mts`](netlify/functions/fetch-page.mts).

---

## Getting Started

### Prerequisites
- **Node.js 22.22.2+, 24.15+ or 26+** (required by the test tools, Vitest and jsdom)
- **npm**

### Commands

| Command | Description |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run dev` | Start Vite dev server with local `/api/fetch-page` middleware |
| `npm run build` | Type-check (`tsc --noEmit`) and build production bundle into `dist/` |
| `npm run preview` | Preview `dist/` locally with `/api/fetch-page` middleware |
| `npm start` | Run standalone Node server (`server.mjs`, default port `8765`) |
| `npm run typecheck` | Run TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Run the Vitest suite (`10` test files, `152` tests) |
| `npm run test:watch` | Run Vitest in watch mode |

### Testing
The repository includes **10 Vitest test files (152 tests)** covering:
- **Core engine** (`tests/core/`): tokenisation, Porter2 stemming, readability, MATTR, full analysis snapshots, and Louvain graph clustering.
- **UI & exports** (`tests/ui/`): `jsdom`-based tests for forms, history, tables, D3 graph interactions, and CSV/JSON/Markdown export snapshots.
- **Proxy security** (`tests/proxy/page-proxy.test.ts`): IP blocking, URL validation, header/charset handling, redirect loops, size caps, and live local-server integration tests.
- **Utilities** (`tests/shared/pool.test.ts`): concurrency pool behaviour.
- **Fixtures** (`tests/fixtures/`): `article.html`, `product.html`, `competitor-a.html`, `competitor-b.html`, and `plain.txt`.

### Changing the Look
Colours, type sizes, spacing and the heading font (`--font-display`) are set in [`src/styles/tokens.css`](src/styles/tokens.css). The design is light only.

---

## Deployment

### Netlify
`netlify.toml` configures `npm run build`, publishes `dist/`, bundles `netlify/functions/fetch-page.mts` at `/api/fetch-page` with `esbuild`, and sets standard security headers with no environment variables required.

### Standalone Node.js
```bash
npm install
npm run build
PORT=8765 SITE_URL=https://your-site.example npm start
```

| Variable | Description |
| --- | --- |
| `PORT` | Port to listen on (default `8765`) |
| `SITE_URL` | Optional. The tool's public address, which the page fetcher links in its User-Agent so site owners can see what fetched their page. On Netlify the site's URL is used automatically. |

`server.mjs` serves `dist/` and delegates `GET /api/fetch-page` through `netlify/lib/node-adapter.ts` to `netlify/lib/page-proxy.ts`.

---

## Project Structure

```text
.
├── index.html                        # Studio HTML shell, panels, SERP preview & About dialog
├── netlify.toml                      # Netlify build, function & header configuration
├── package.json                      # Dependencies (d3-*, Host Grotesk, @netlify/functions, vite, vitest) & scripts
├── server.mjs                        # Standalone Node server (dist/ + /api/fetch-page)
├── tsconfig.json                     # TypeScript configuration
├── vite.config.ts                    # Vite build & /api/fetch-page middleware
├── vitest.config.ts                  # Vitest test configuration
├── docs/screenshots/                 # README screenshots
├── netlify/
│   ├── functions/fetch-page.mts      # Netlify Function endpoint for /api/fetch-page
│   └── lib/
│       ├── node-adapter.ts           # Node IncomingMessage/ServerResponse ↔ Web API adapter
│       └── page-proxy.ts             # SSRF-hardened page fetcher
├── src/
│   ├── main.ts                       # Entrypoint wiring
│   ├── wordfreq-en.ts                # Zipf English word-frequency corpus (19,846 words)
│   ├── core/                         # Pure NLP, checks, scoring, Louvain graph & comparison engine
│   │   ├── checks/                   # check.ts, content.ts, http.ts, onpage.ts, target.ts
│   │   ├── extract/                  # html.ts, text.ts
│   │   ├── text/                     # porter2.ts, readability.ts, tokens.ts
│   │   └── *.ts                      # analyse, compare, concordance, entities, frequency, graph, intent, placement, scoring, sentences, spread, terms, types, url, util
│   ├── shared/                       # format.ts, pool.ts
│   ├── styles/                       # tokens.css, base.css, layout.css, print.css, components/, features/
│   └── ui/
│       ├── graph/                    # GraphView.ts, describe.ts, find.ts, layout.ts, model.ts, palette.ts, renderer.ts, side.ts
│       ├── render/                   # checks.ts, compare.ts, extracted.ts, score.ts, summary.ts, terms.ts
│       ├── export/                   # csv.ts, json.ts, markdown.ts
│       └── *.ts                      # controls, dom, fetch, form, history, keywords, labels, layout, menu, prefs, results, run, sections, state, status, table
└── tests/                            # Vitest unit, snapshot, UI (jsdom) & proxy tests + fixtures
```

---

## License & Attributions
- Headings and controls use [Host Grotesk](https://github.com/Element-Type/HostGrotesk) (SIL Open Font License 1.1), served with the site from `@fontsource-variable/host-grotesk`.
- Background word-frequency data in `src/wordfreq-en.ts` is derived from Robyn Speer's `wordfreq` corpus (CC BY-SA 4.0, [doi:10.5281/zenodo.7199437](https://doi.org/10.5281/zenodo.7199437)).
- Repository code is licensed under the MIT License (`LICENSE`).
