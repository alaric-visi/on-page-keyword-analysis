/** URL box validation. */

export type UrlCheck = { valid: true; url: string } | { valid: false; error: string };

function parseIPv4(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

function isNonPublicIPv4([a, b, c]: number[]): boolean {
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isNonPublicIPv6(host: string): boolean {
  if (host === '::' || host === '::1') return true;
  const first = host.split(':')[0];
  if (first.length === 4 && /^f[cd]/.test(first)) return true; // fc00::/7 unique local
  if (first.length === 4 && /^fe[89ab]/.test(first)) return true; // fe80::/10 link-local
  if (first.length === 4 && /^ff/.test(first)) return true; // multicast
  const mapped = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapped) {
    const hi = parseInt(mapped[1], 16);
    const lo = parseInt(mapped[2], 16);
    return isNonPublicIPv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  }
  return false;
}

/**
 * Validates and normalises what's typed in the URL box. This is a usability
 * check, not a security control: the site's page fetcher enforces the real
 * restrictions (see netlify/lib/page-proxy.ts).
 */
export function validateUrl(urlString: string): UrlCheck {
  let u: URL;
  try {
    u = new URL(String(urlString).trim());
  } catch {
    return { valid: false, error: 'That isn’t a valid URL. Include the protocol, e.g. https://example.com/page' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { valid: false, error: 'Only http:// and https:// URLs can be analysed' };
  }
  if (u.username || u.password) {
    return { valid: false, error: 'Remove the username and password from the URL' };
  }
  const host = u.hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
  const local = 'Local and private network addresses can’t be fetched. Paste the page’s HTML into Text mode instead.';
  if (!host) return { valid: false, error: 'That URL has no host name' };
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) {
    return { valid: false, error: local };
  }
  const v4 = parseIPv4(host);
  if (v4) {
    if (isNonPublicIPv4(v4)) return { valid: false, error: local };
  } else if (host.indexOf(':') !== -1) {
    if (isNonPublicIPv6(host)) return { valid: false, error: local };
  } else if (host.indexOf('.') === -1) {
    return { valid: false, error: 'Enter a full public domain, e.g. example.com' };
  }
  return { valid: true, url: u.href };
}
