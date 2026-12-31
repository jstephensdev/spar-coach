import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  build: { outDir: isSsrBuild ? "dist/server" : "dist/web" },
  server: {
    host: true,
    port: 5174,
    strictPort: true,
    // On Windows, Docker doesn't tell Vite when a file is saved, so Vite checks for itself.
    watch: { usePolling: true },
    // The dev container's own reviews are never shown in the browser. This list replaces
    // Vite's own, so Vite's defaults are repeated.
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        ".npmrc",
        ".yarnrc.yml",
        "**/.git/**",
        "**/private/**",
      ],
    },
    // The host and origin are passed on unchanged, so that the server can still refuse other
    // websites (PRIVATE-05).
    proxy: { "/api": { target: "http://localhost:8080", changeOrigin: false } },
  },
  test: {
    projects: [
      {
        extends: true,
        test: { name: "unit", environment: "node", include: ["tests/unit/**/*.test.ts"] },
      },
      {
        extends: true,
        test: {
          name: "component",
          environment: "jsdom",
          include: ["tests/unit/**/*.test.tsx"],
          setupFiles: ["tests/setup.ts"],
        },
      },
    ],
  },
}));
