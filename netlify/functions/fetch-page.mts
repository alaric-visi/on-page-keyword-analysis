/**
 * Netlify Function: same-origin page fetcher for On-Page Keyword Analysis.
 * Location: netlify/functions/fetch-page.mts, with the shared code in netlify/lib/.
 */
import type { Config, Context } from '@netlify/functions';
import { handleProxyRequest } from '../lib/page-proxy';

// The site's URL goes in the User-Agent, so site owners can see what fetched their page
export default (req: Request, context: Context) => handleProxyRequest(req, { siteUrl: context.site?.url });

export const config: Config = {
    path: '/api/fetch-page',
    method: 'GET',
    // An analysis makes up to 5 requests (the page plus up to 4 competitors), so this allows at least 12 analyses a minute per visitor.
    rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
