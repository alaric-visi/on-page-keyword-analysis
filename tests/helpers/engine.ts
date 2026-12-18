/**
 * Test-side adapter for the analysis engine.
 *
 * Tests talk to the engine only through this file, so a refactor of the
 * engine's module layout changes this adapter, not the tests or snapshots.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as engine from '../../src/core';
import type { HttpInfo, Results, Source } from '../../src/core';

export { engine };

export function fixture(name: string): string {
  // Vitest runs from the project root; import.meta.url isn't a file: URL under jsdom.
  return readFileSync(resolve('tests/fixtures', name), 'utf8');
}

/** Same shape the app builds for a fetched page (see makeUrlSource in the UI). */
export function urlSource(html: string, url: string, http: HttpInfo | null = null): Source {
  const pageUrl = http && typeof http.finalUrl === 'string' ? http.finalUrl : url;
  const extracted = engine.extractFromHTML(html, { url: pageUrl });
  return {
    kind: 'url',
    label: url,
    url: pageUrl,
    requestedUrl: url,
    title: extracted.title,
    blocks: extracted.blocks,
    page: extracted.page,
    via: http ? 'the site’s page fetcher' : 'test',
    http,
    fetchTime: 0,
  };
}

/** Results without the run-specific timestamp, for snapshots. */
export function stable(results: Results) {
  const { timestamp: _t, ...rest } = results;
  return rest;
}
