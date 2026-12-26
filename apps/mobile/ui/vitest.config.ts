import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@desktop": fileURLToPath(new URL("../../desktop/ui/src", import.meta.url)) },
    dedupe: ["react", "react-dom", "@retail/ui-kit"],
  },
  define: { __APP_VERSION__: JSON.stringify("test") },
  test: { environment: "jsdom", globals: true, include: ["src/**/*.test.{ts,tsx}"] },
});
