import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  decodeBody,
  fetchPage,
  handleProxyRequest,
  isPublicAddress,
  ProxyError,
  userAgentFor,
  validateTarget,
} from '../../netlify/lib/page-proxy';

describe('isPublicAddress', () => {
  it.each([
    ['8.8.8.8', true],
    ['1.1.1.1', true],
    ['2606:4700:4700::1111', true],
    ['127.0.0.1', false],
    ['10.1.2.3', false],
    ['172.20.0.1', false],
    ['192.168.0.10', false],
    ['169.254.169.254', false],
    ['100.64.0.1', false],
    ['0.0.0.0', false],
    ['::1', false],
    ['fe80::1', false],
    ['fd00::1', false],
    ['::ffff:127.0.0.1', false],
    ['::ffff:7f00:1', false],
    ['::ffff:8.8.8.8', true],
    ['[::1]', false],
    ['example.com', false],
  ])('%s → %s', (ip, expected) => {
    expect(isPublicAddress(ip)).toBe(expected);
  });
});

describe('validateTarget', () => {
  const rejects = (url: string, code: string) => {
    expect(() => validateTarget(url)).toThrow(ProxyError);
    try {
      validateTarget(url);
    } catch (err) {
      expect((err as ProxyError).code).toBe(code);
    }
  };

  it('accepts public http(s) URLs on standard ports', () => {
    expect(validateTarget('https://example.com/page?x=1').href).toBe('https://example.com/page?x=1');
    expect(validateTarget('http://example.com:80/').href).toBe('http://example.com/');
  });

  it.each([
    ['not a url', 'invalid_url'],
    ['ftp://example.com/', 'invalid_url'],
    ['https://user:pw@example.com/', 'invalid_url'],
    ['https://example.com:8443/', 'invalid_url'],
    ['http://localhost/', 'blocked_address'],
    ['http://app.localhost/', 'blocked_address'],
    ['http://printer.local/', 'blocked_address'],
    ['http://metadata.google.internal/', 'blocked_address'],
    ['http://intranet/', 'blocked_address'],
    ['http://127.0.0.1/', 'blocked_address'],
    ['http://[::1]/', 'blocked_address'],
    ['http://169.254.169.254/latest/meta-data', 'blocked_address'],
  ])('rejects %s (%s)', (url, code) => rejects(url, code));
});

describe('userAgentFor', () => {
  it('links only an http(s) origin, and never anything that could break the header', () => {
    expect(userAgentFor('https://tools.example.com/keywords')).toBe('Mozilla/5.0 (compatible; OnPageKeywordAnalysis/1.0; +https://tools.example.com)');
    for (const bad of ['', 'javascript:alert(1)', 'not a url', 'https://a.example.com\r\nX-Evil: 1']) {
      expect(userAgentFor(bad)).not.toMatch(/[\r\n]|javascript|\+/);
    }
  });
});

describe('decodeBody', () => {
  it('defaults to UTF-8', () => {
    expect(decodeBody(Buffer.from('café', 'utf8'), 'text/html')).toEqual({ text: 'café', charset: 'utf-8' });
  });

  it('uses the Content-Type charset', () => {
    expect(decodeBody(Buffer.from([0x63, 0x61, 0x66, 0xe9]), 'text/html; charset=ISO-8859-1')).toEqual({ text: 'café', charset: 'iso-8859-1' });
  });

  it('falls back to <meta charset>', () => {
    const body = Buffer.concat([Buffer.from('<meta charset="windows-1252"><p>'), Buffer.from([0x93, 0x68, 0x69, 0x94])]);
    expect(decodeBody(body, 'text/html').text).toBe('<meta charset="windows-1252"><p>“hi”');
  });

  it('lets a BOM win', () => {
    expect(decodeBody(Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69]), 'text/html; charset=latin1').charset).toBe('utf-8');
  });
});

describe('handleProxyRequest', () => {
  const call = async (url: string, init: RequestInit = {}) => {
    const res = await handleProxyRequest(new Request(url, init));
    return { status: res.status, body: await res.json() };
  };

  it('allows GET only', async () => {
    const res = await call('http://app.test/api/fetch-page?url=https://example.com', { method: 'POST' });
    expect(res.status).toBe(405);
    expect(res.body.error.code).toBe('method_not_allowed');
  });

  it('rejects cross-site browser requests', async () => {
    const res = await call('http://app.test/api/fetch-page?url=https://example.com', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('needs a url parameter', async () => {
    const res = await call('http://app.test/api/fetch-page');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_url');
  });

  it('blocks private addresses before any network activity', async () => {
    const res = await call('http://app.test/api/fetch-page?url=http://10.0.0.1/', { headers: { 'Sec-Fetch-Site': 'same-origin' } });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      ok: false,
      error: { code: 'blocked_address', message: expect.any(String) },
      message: expect.any(String),
    });
  });
});

describe('fetchPage against a local server', () => {
  let server: http.Server;
  let origin = '';
  let port = '';

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      switch (req.url) {
        case '/start':
          res.writeHead(301, { Location: '/middle' }).end();
          break;
        case '/middle':
          res.writeHead(302, { Location: `${origin}/final` }).end();
          break;
        case '/final': {
          const html = '<!doctype html><title>Final</title><p>Hello from the final page.</p>';
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Encoding': 'gzip',
            'X-Robots-Tag': 'noindex',
            'Set-Cookie': 'secret=1',
          });
          res.end(zlib.gzipSync(html));
          break;
        }
        case '/image':
          res.writeHead(200, { 'Content-Type': 'image/png' }).end(Buffer.alloc(10));
          break;
        case '/big':
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end('x'.repeat(5000));
          break;
        case '/to-localhost':
          res.writeHead(302, { Location: `http://localhost:${port}/final` }).end();
          break;
        case '/loop':
          res.writeHead(302, { Location: '/loop' }).end();
          break;
        case '/whoami':
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(req.headers['user-agent'] ?? '');
          break;
        default:
          res.writeHead(404, { 'Content-Type': 'text/html' }).end('<p>Not found</p>');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = String((server.address() as AddressInfo).port);
    origin = `http://127.0.0.1:${port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const local = () => ({ allowedPorts: ['', port], isAddressAllowed: () => true });

  it('follows redirects, decompresses and passes selected headers', async () => {
    const page = await fetchPage(`${origin}/start`, local());
    expect(page.status).toBe(200);
    expect(page.finalUrl).toBe(`${origin}/final`);
    expect(page.redirects).toEqual([
      { url: `${origin}/start`, status: 301 },
      { url: `${origin}/middle`, status: 302 },
    ]);
    expect(page.html).toContain('Hello from the final page.');
    expect(page.headers['x-robots-tag']).toBe('noindex');
    expect(page.headers['content-encoding']).toBe('gzip');
    expect(page.headers['set-cookie']).toBeUndefined();
    expect(page.timing.ttfbMs).toBeGreaterThanOrEqual(0);
    expect(page.transferBytes).toBeLessThan(page.bytes + 100);
  });

  it('returns upstream error statuses as data', async () => {
    const page = await fetchPage(`${origin}/missing`, local());
    expect(page.ok).toBe(true);
    expect(page.status).toBe(404);
  });

  it('refuses non-text content', async () => {
    await expect(fetchPage(`${origin}/image`, local())).rejects.toMatchObject({ code: 'unsupported_content', httpStatus: 415 });
  });

  it('caps the body size', async () => {
    const page = await fetchPage(`${origin}/big`, { ...local(), maxBytes: 1000 });
    expect(page.truncated).toBe(true);
    expect(page.bytes).toBe(1000);
  });

  it('re-validates every redirect hop', async () => {
    await expect(fetchPage(`${origin}/to-localhost`, local())).rejects.toMatchObject({ code: 'blocked_address' });
  });

  it('stops redirect loops', async () => {
    await expect(fetchPage(`${origin}/loop`, { ...local(), maxRedirects: 3 })).rejects.toMatchObject({ code: 'too_many_redirects' });
  });

  it('names the tool honestly in the User-Agent, linking the site when it is known', async () => {
    const named = await fetchPage(`${origin}/whoami`, { ...local(), siteUrl: 'https://tools.example.com/keywords?x=1' });
    expect(named.html).toBe('Mozilla/5.0 (compatible; OnPageKeywordAnalysis/1.0; +https://tools.example.com)');
    const unnamed = await fetchPage(`${origin}/whoami`, local());
    expect(unnamed.html).toBe('Mozilla/5.0 (compatible; OnPageKeywordAnalysis/1.0)');
  });

  it('blocks loopback with the default address policy', async () => {
    await expect(fetchPage(`${origin}/final`, { allowedPorts: ['', port] })).rejects.toMatchObject({ code: 'blocked_address' });
  });
});
