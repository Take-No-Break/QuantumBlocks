import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  build: {
    // The lazily loaded 3D viewer chunk is mostly three.js (about 0.9 MB minified, 0.25 MB gzip).
    chunkSizeWarningLimit: 1000,
  },
});
