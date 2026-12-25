import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 15_000,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Next.js marker package; a no-op outside the Next runtime.
      "server-only": fileURLToPath(new URL("./test/setup-server-only.ts", import.meta.url)),
    },
  },
});
