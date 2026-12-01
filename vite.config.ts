import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server only. The public API refuses browser requests from origins other than the
// production site, so `npm run dev` relays dataset requests through this server without an
// Origin header. Local previews show live data without database credentials. Builds are unaffected.
const publicApi: ProxyOptions = {
  target: 'https://api.skynetcountdown.org',
  changeOrigin: true,
  configure: (proxy) => {
    proxy.on('proxyReq', (request) => { request.removeHeader('origin'); });
  },
};

export default defineConfig({
  plugins: [react()],
  base: './',
  server: { proxy: { '/dataset': publicApi, '/exports/': publicApi } },
});
