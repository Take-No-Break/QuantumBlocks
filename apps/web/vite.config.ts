import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  // The shared copy (docs/SHARING.md) is served by `vite preview` on loopback only and reached
  // through a Cloudflare quick tunnel, whose random host names end in .trycloudflare.com.
  preview: { host: "127.0.0.1", port: 4173, strictPort: true, allowedHosts: [".trycloudflare.com"] },
  build: {
    // The lazily loaded 3D viewer chunk is mostly three.js (about 0.9 MB minified, 0.25 MB gzip).
    chunkSizeWarningLimit: 1000,
  },
});
