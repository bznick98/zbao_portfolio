import type { Plugin } from 'vite';
import handler from '../api/gallery.mjs';

// Serves /api/gallery during `npm run dev`, the same way Vercel serves api/gallery.mjs in production.
export function galleryApi(env: Record<string, string>): Plugin {
  return { name: 'gallery-api', configureServer(server) {
    for (const [key, value] of Object.entries(env)) if (/UNSPLASH_ACCESS_KEY/.test(key) && !process.env[key]) process.env[key] = value;
    server.middlewares.use(async (req, res, next) => {
      if (req.url?.split('?')[0] !== '/api/gallery') return next();
      const response = {
        status(code: number) { res.statusCode = code; return response; },
        setHeader(name: string, value: string) { res.setHeader(name, value); },
        json(data: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); },
      };
      await handler({ method: req.method }, response);
    });
  } };
}
