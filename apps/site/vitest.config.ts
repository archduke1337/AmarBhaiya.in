import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: path.resolve(__dirname, "src/__tests__/empty-module.ts") },
      { find: /^@\/(.*)$/, replacement: path.resolve(__dirname, "src/$1") },
    ],
  },
  test: {
    include: ["src/__tests__/**/*.test.ts"],
    environment: "node",
    setupFiles: ["src/__tests__/setup.ts"],
  },
});
