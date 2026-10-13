import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served by Flask under /v2/. In dev, Vite proxies the API to a Flask instance
// started with scripts/dev_web.py (default port 9090).
const backend = process.env.BACKEND_URL ?? "http://localhost:9090";
const proxied = ["/api", "/garmin", "/cleanup", "/status", "/download_recording"];

export default defineConfig({
  base: "/v2/",
  plugins: [react()],
  server: {
    proxy: Object.fromEntries(proxied.map((path) => [path, backend])),
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
});
