import { defineConfig, type Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleProxyRequest } from './netlify/lib/page-proxy';

function createFetchPageMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? '';
    const pathname = url.split('?')[0] ?? '';

    if (pathname !== '/api/fetch-page') {
      return next();
    }

    try {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }

      const host = req.headers.host || 'localhost:5173';
      const webReq = new Request(`http://${host}${url}`, {
        method: req.method || 'GET',
        headers,
      });

      const webRes = await handleProxyRequest(webReq);
      res.statusCode = webRes.status;
      webRes.headers.forEach((val, key) => {
        res.setHeader(key, val);
      });
      const text = await webRes.text();
      res.end(text);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          ok: false,
          error: {
            code: 'upstream_error',
            message: err instanceof Error ? err.message : 'Internal server error',
          },
          message: err instanceof Error ? err.message : 'Internal server error',
        }),
      );
    }
  };
}

function fetchPageProxyPlugin(): Plugin {
  return {
    name: 'page-keyword-analysis-fetch-proxy',
    configureServer(server) {
      server.middlewares.use(createFetchPageMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createFetchPageMiddleware());
    },
  };
}

export default defineConfig({
  plugins: [fetchPageProxyPlugin()],
  server: {
    port: 5173,
  },
});
