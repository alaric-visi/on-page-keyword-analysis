/**
 * Serves the page fetcher from a plain Node HTTP server (the Vite dev server and server.mjs),
 * by converting between Node's request/response objects and the Web Request/Response the
 * Netlify Function uses.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleProxyRequest } from './page-proxy';

export const FETCH_PAGE_PATH = '/api/fetch-page';

export function toWebRequest(req: IncomingMessage, fallbackHost: string): Request {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(name, value);
        else if (Array.isArray(value)) headers.set(name, value.join(', '));
    }
    return new Request(`http://${req.headers.host || fallbackHost}${req.url ?? '/'}`, { method: req.method || 'GET', headers });
}

export async function sendWebResponse(res: ServerResponse, webRes: Response): Promise<void> {
    res.statusCode = webRes.status;
    webRes.headers.forEach((value, name) => res.setHeader(name, value));
    res.end(Buffer.from(await webRes.arrayBuffer()));
}

/** Handle GET /api/fetch-page. Returns false, without responding, for any other path. */
/** `siteUrl` is the tool's public address, linked in the User-Agent; leave it out for local development. */
export async function serveFetchPage(req: IncomingMessage, res: ServerResponse, fallbackHost: string, siteUrl?: string): Promise<boolean> {
    if ((req.url ?? '').split('?')[0] !== FETCH_PAGE_PATH) return false;
    try {
        await sendWebResponse(res, await handleProxyRequest(toWebRequest(req, fallbackHost), { siteUrl }));
    } catch (error) {
        // handleProxyRequest answers its own errors; this only catches a failure in the adapter itself
        const message = error instanceof Error ? error.message : 'Internal server error';
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: { code: 'upstream_error', message }, message }));
    }
    return true;
}
