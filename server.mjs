/**
 * Standalone production Node server for On-Page Keyword Analysis.
 * Serves the built static assets from ./dist and handles GET /api/fetch-page
 * with the SSRF-hardened page fetcher in ./netlify/lib/page-proxy.ts.
 *
 * Usage:
 *   npm run build
 *   npm start
 *
 * Environment: PORT (default 8765); SITE_URL, the tool's public address, which the page fetcher
 * links in its User-Agent so site owners can see what fetched their page.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

register();

const { serveFetchPage } = await import('./netlify/lib/node-adapter.ts');

const DIST_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const PORT = Number(process.env.PORT || 8765);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/** The same headers netlify.toml sets on every response. */
const SECURITY_HEADERS = {
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function sendText(res, status, text) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(text);
}

/** A file inside dist for the request path, or null when the path would escape it. */
function resolveStatic(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const filePath = path.join(DIST_DIR, decoded === '/' ? 'index.html' : decoded);
  const rel = path.relative(DIST_DIR, filePath);
  return rel.startsWith('..') || path.isAbsolute(rel) ? null : filePath;
}

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  if (await serveFetchPage(req, res, `localhost:${PORT}`, process.env.SITE_URL)) return;

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return sendText(res, 405, 'Method not allowed');
  }
  const pathname = (req.url || '/').split('?')[0];
  let filePath = resolveStatic(pathname);
  if (!filePath) return sendText(res, 403, 'Forbidden');
  // Unknown paths get the app page
  if (!isFile(filePath)) filePath = path.join(DIST_DIR, 'index.html');
  if (!isFile(filePath)) return sendText(res, 404, 'Not found. Run `npm run build` first.');

  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  // Vite gives built assets content-hashed names, so they can be cached for good
  const hashed = path.relative(DIST_DIR, filePath).startsWith(`assets${path.sep}`);
  res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`On-Page Keyword Analysis listening on http://localhost:${PORT}`);
});
