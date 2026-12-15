import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "happy-dom",
    setupFiles: "./src/test/setup.ts"
  },
  server: {
    port: 5173,
    proxy: {
      "/governance/advisories/": {
        target: "http://localhost:8085",
        changeOrigin: true
      },
      "/api": {
        target: "http://localhost:8085",
        changeOrigin: true
      },
      "/governance/advisories": {
        target: "http://localhost:8085",
        changeOrigin: true
      }
    }
  },
  preview: {
    port: 4173
  }
});
