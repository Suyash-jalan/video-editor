import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(
      new URL(process.env.WEB_ORIGIN ?? 'http://localhost:5173').port || 5173,
    ),
    strictPort: true,
    proxy: {
      '/api': {
        ws: true,
        target: `http://127.0.0.1:${process.env.PORT ?? '4000'}`,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
