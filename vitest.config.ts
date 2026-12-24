import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    env: { TZ: "Europe/Paris" },
    // L'installation (Dockerfile) lance les tests sur le serveur de l'Athlète : plus lent, il ne doit pas la faire échouer.
    testTimeout: 30_000,
  },
});
