import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { coffeeApi } from './server/coffee-api';
import { galleryApi } from './server/gallery-api';
import { visaApi } from './server/visa-api';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [tailwindcss(), react(), coffeeApi(env), galleryApi(env), visaApi(env)],
      css: { postcss: { plugins: [] } },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
