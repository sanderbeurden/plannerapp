import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    mode !== "test" && cloudflare({
      remoteBindings: false,
      persistState: process.env.SJEDULE_TEST_STATE ? { path: process.env.SJEDULE_TEST_STATE } : true,
    }),
  ],
  resolve: { alias: { "@": resolve("./src") } },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: true,
  },
}));
