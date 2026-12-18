import { defineConfig, type Connect, type Plugin } from 'vite';
import { serveFetchPage } from './netlify/lib/node-adapter';

const PORT = 5173;

/** Serves /api/fetch-page in `vite dev` and `vite preview`, as the Netlify Function does in production. */
function fetchPageProxyPlugin(): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    serveFetchPage(req, res, `localhost:${PORT}`).then((handled) => {
      if (!handled) next();
    }, next);
  };
  return {
    name: 'page-keyword-analysis-fetch-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    }
  };
}

export default defineConfig({
  plugins: [fetchPageProxyPlugin()],
  server: { port: PORT }
});
