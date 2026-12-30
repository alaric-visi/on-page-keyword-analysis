/**
 * Pages are fetched by the site's own page fetcher (/api/fetch-page). It returns the page plus
 * status, redirects, headers and timing, and refuses private network addresses. Its answer is
 * final: a 404 or a blocked address isn't retried elsewhere.
 */
import { validateUrl, type HttpInfo } from '../core';
import { errorText } from '../shared/format';

const PROXY_PATH = document.querySelector<HTMLMetaElement>('meta[name="keyword-analyser-proxy"]')?.content || '/api/fetch-page';
const FETCH_TIMEOUT_MS = 30000;
const PASTE_HINT = ' Paste the article or its HTML instead (Paste text or HTML tab).';
export const FETCHER_NAME = 'the site’s page fetcher';

export interface FetchedPage {
  html: string;
  http: HttpInfo;
}

/** The fetcher's JSON answer: a page (any upstream status) or an error. */
type ProxyAnswer =
  | ({ ok: true; html: string } & HttpInfo)
  | { ok: false; message?: string };

export function abortError(): Error {
  const err = new Error('Analysis cancelled');
  err.name = 'AbortError';
  return err;
}

export const isAbort = (err: unknown): boolean => err instanceof Error && err.name === 'AbortError';

/** fetch() plus reading the JSON body, with a timeout, linked to the caller's AbortSignal. */
async function fetchJson(url: string, signal: AbortSignal): Promise<{ res: Response; data: unknown }> {
  if (signal.aborted) throw abortError();
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
    const data: unknown = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : null;
    return { res, data };
  } catch (err) {
    if (signal.aborted) throw abortError();
    if (timedOut) throw new Error('The site’s page fetcher timed out. The page may be very slow or very large.');
    const reason = err instanceof TypeError ? 'network error' : errorText(err);
    throw new Error(`Couldn’t reach the site’s page fetcher (${reason}).${PASTE_HINT}`);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

const isAnswer = (data: unknown): data is ProxyAnswer =>
  !!data && typeof data === 'object' && typeof (data as { ok?: unknown }).ok === 'boolean';

/** Fetch a page's HTML and HTTP details through the site's page fetcher. */
export async function fetchPage(url: string, signal: AbortSignal): Promise<FetchedPage> {
  const check = validateUrl(url);
  if (!check.valid) throw new Error(check.error);
  const endpoint = new URL(PROXY_PATH, location.href);
  endpoint.searchParams.set('url', check.url);
  const { res, data } = await fetchJson(endpoint.href, signal);
  if (res.status === 429) throw new Error('Too many pages fetched in the last minute. Wait a moment and try again.');
  if (!isAnswer(data)) throw new Error(`The site’s page fetcher isn’t available here (HTTP ${res.status}).${PASTE_HINT}`);
  if (!data.ok) throw new Error(data.message || 'The page couldn’t be fetched.');
  if (data.status >= 400) {
    throw new Error(`The page returned HTTP ${data.status}${data.statusText ? ` ${data.statusText}` : ''}, so there’s nothing useful to analyse. Check the URL.`);
  }
  const { html, ok: _ok, ...http } = data;
  return { html, http };
}
