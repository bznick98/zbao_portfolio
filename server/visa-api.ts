import type { Plugin } from 'vite';
import { handleCheck } from './visa-check.mjs';
import { handleVisa } from './visa-store.mjs';

// Serves /api/visa and /api/visa-check during `npm run dev`, the same way Vercel serves api/visa*.mjs in production.
export function visaApi(env: Record<string, string>): Plugin {
  return { name: 'visa-api', configureServer(server) {
    for (const [key, value] of Object.entries(env)) if (/^(KV|UPSTASH_REDIS)_REST/.test(key) && !process.env[key]) process.env[key] = value;
    server.middlewares.use(async (req, res, next) => {
      const handle = { '/api/visa': handleVisa, '/api/visa-check': handleCheck }[req.url?.split('?')[0] ?? ''];
      if (!handle) return next();
      let body = '';
      for await (const chunk of req) body += chunk;
      const response = {
        status(code: number) { res.statusCode = code; return response; },
        setHeader(name: string, value: string) { res.setHeader(name, value); },
        json(data: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); },
      };
      await handle({ method: req.method, headers: req.headers, body }, response);
    });
  } };
}
