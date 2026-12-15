/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

// Dev server only (never in a build): serves your own backup at /__dev/fixture.bin on 127.0.0.1 so the
// sandbox can be exercised without a file picker. Backups live in firmware-backup/, which git ignores.
function devFixture(): Plugin {
  const files: Record<string, string> = {
    '/__dev/fixture.bin': './firmware-backup/hydra10-full-via-settings-channel.bin',
    // the same image with the Firmware+ add-on, for trying the live-status UI in the sandbox
    '/__dev/fixture-plus.bin': './firmware-plus/hydra10-firmware-plus-real-65536.bin',
  };
  return {
    name: 'dev-fixture',
    apply: 'serve',
    configureServer(server) {
      for (const [route, rel] of Object.entries(files)) {
        const file = fileURLToPath(new URL(rel, import.meta.url));
        server.middlewares.use(route, (_req, res) => {
          if (!existsSync(file)) { res.statusCode = 404; res.end(); return; }
          res.setHeader('Content-Type', 'application/octet-stream');
          res.end(readFileSync(file));
        });
      }
    },
  };
}

export default defineConfig({
  // GitHub Pages serves a project site from /<repository>/; the deploy workflow sets this
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss(), devFixture()],
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
