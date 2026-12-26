import type { Plugin } from 'vite';
import { handleVisa } from './visa-store.mjs';

// Serves /api/visa during `npm run dev`, the same way Vercel serves api/visa.mjs in production.
export function visaApi(env: Record<string, string>): Plugin {
  return { name: 'visa-api', configureServer(server) {
    for (const [key, value] of Object.entries(env)) if (/^(KV|UPSTASH_REDIS)_REST/.test(key) && !process.env[key]) process.env[key] = value;
    server.middlewares.use(async (req, res, next) => {
      if (req.url?.split('?')[0] !== '/api/visa') return next();
      let body = '';
      for await (const chunk of req) body += chunk;
      const response = {
        status(code: number) { res.statusCode = code; return response; },
        setHeader(name: string, value: string) { res.setHeader(name, value); },
        json(data: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); },
      };
      await handleVisa({ method: req.method, headers: req.headers, body }, response);
    });
  } };
}
