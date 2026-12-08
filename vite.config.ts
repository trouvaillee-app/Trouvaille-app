import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              name: "chunk-compose",
              test: /[\\/]src[\\/]lib[\\/](posterComposer|posterComposerViral|framePresets|composeVideoEngine)\.ts/,
            },
            {
              name: "chunk-print-tables",
              test: /[\\/]src[\\/]assets[\\/]print-tables\.b64/,
            },
            {
              name: "chunk-vendor-react",
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: "chunk-vendor-supabase",
              test: /[\\/]node_modules[\\/]@supabase[\\/]/,
            },
            {
              name: "chunk-vendor-rc",
              test: /[\\/]node_modules[\\/]@revenuecat[\\/]/,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
  server: {
    host: true,
    port: 5175,
  },
});
