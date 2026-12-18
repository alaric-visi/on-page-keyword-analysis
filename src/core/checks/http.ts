/** Checks that need the HTTP response (status, redirects, headers, timing) from the site's page fetcher. */
import type { Check, HttpInfo } from '../types';
import { fmt, safeUrl } from '../util';
import { checkMaker } from './check';

const HTTP_THRESHOLDS = { ttfbGood: 600, ttfbWarning: 1500, uncompressedBytes: 20000 };

const check = checkMaker('onPage');

function statusCheck(h: HttpInfo): Check {
  const value = `${h.status}${h.statusText ? ` ${h.statusText}` : ''}`;
  const detail = 'The status code the server returned for the final URL.';
  if (h.status >= 200 && h.status < 300 && h.status !== 204) {
    return check({
      id: 'status', label: 'HTTP status', status: h.status === 200 ? 'good' : 'warning', value, detail,
      fix: `The page returned ${value} rather than 200 OK. Check that this is intended.`, weight: 3
    });
  }
  return check({
    id: 'status', label: 'HTTP status', status: 'poor', value, detail,
    fix: `The page returned ${value}. Search engines won’t index a page that doesn’t return 200 OK.`, weight: 5
  });
}

function redirectCheck(h: HttpInfo): Check {
  const hops = h.redirects || [];
  const base = { id: 'redirects', label: 'Redirects', weight: 2 };
  const detail = 'Redirects between the URL you entered and the page that was analysed. Each hop adds delay; temporary redirects (302, 307) don’t tell search engines the move is permanent.';
  if (!hops.length) return check({ ...base, status: 'good', value: 'None', detail });
  const chain = hops.map((r) => r.status).join(' → ');
  const temporary = hops.find((r) => r.status === 302 || r.status === 307);
  if (hops.length >= 2) {
    return check({
      ...base, status: 'warning', value: `${hops.length} hops (${chain})`, detail,
      fix: `The URL goes through ${hops.length} redirects (${chain}) before reaching ${h.finalUrl}. Link to the final URL directly, and make each old URL redirect straight there.`
    });
  }
  if (temporary) {
    return check({
      ...base, status: 'warning', value: `1 temporary (${temporary.status})`, detail,
      fix: `The URL uses a temporary ${temporary.status} redirect to ${h.finalUrl}. If the move is permanent, use a 301 or 308 so search engines transfer signals to the new URL.`
    });
  }
  return check({
    ...base, status: 'info', value: `1 permanent (${hops[0].status})`,
    detail: `${detail} One permanent redirect is fine, but internal links should point at ${h.finalUrl} directly.`
  });
}

export function httpChecks(h: HttpInfo): Check[] {
  const out = [statusCheck(h), redirectCheck(h)];

  const finalUrl = safeUrl(h.finalUrl);
  const httpsDetail = 'Whether the final page is served over a secure connection.';
  out.push(finalUrl && finalUrl.protocol === 'https:'
    ? check({ id: 'https', label: 'HTTPS', status: 'good', value: 'Yes', detail: httpsDetail, weight: 2 })
    : check({
      id: 'https', label: 'HTTPS', status: 'poor', value: 'No', detail: httpsDetail, weight: 3,
      fix: 'The page is served over plain HTTP. Serve it over HTTPS and redirect HTTP to HTTPS; browsers mark HTTP pages as not secure.'
    }));

  const ms = h.timing && typeof h.timing.ttfbMs === 'number' ? h.timing.ttfbMs : null;
  if (ms !== null) {
    out.push(check({
      id: 'ttfb',
      label: 'Server response time',
      status: ms < HTTP_THRESHOLDS.ttfbGood ? 'good' : ms < HTTP_THRESHOLDS.ttfbWarning ? 'warning' : 'poor',
      value: `${fmt(ms)} ms`,
      detail: 'Time to first byte for the final page, measured from the analyser’s server in the US, so distance adds some delay. Under 600 ms is good.',
      fix: `The server took ${fmt(ms)} ms to start responding. Page caching, a CDN or faster hosting would help visitors and crawlers.`,
      weight: 1
    }));
  }

  const enc = (h.headers && h.headers['content-encoding']) || '';
  const compressionDetail = 'Whether the HTML is compressed in transit (gzip, Brotli or zstd).';
  if (enc) {
    out.push(check({ id: 'compression', label: 'Compression', status: 'good', value: enc, detail: compressionDetail, weight: 1 }));
  } else if ((h.bytes || 0) > HTTP_THRESHOLDS.uncompressedBytes) {
    out.push(check({
      id: 'compression', label: 'Compression', status: 'warning', value: 'None', detail: compressionDetail, weight: 1,
      fix: `The ${fmt(Math.round((h.bytes || 0) / 1024))} KB of HTML is sent uncompressed. Turning on gzip or Brotli compression would make it download several times faster.`
    }));
  }
  return out;
}
