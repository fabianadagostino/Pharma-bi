import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

const templateRoot = path.resolve(import.meta.dirname);

const alias = {
  "@": path.resolve(templateRoot, "client", "src"),
  "@shared": path.resolve(templateRoot, "shared"),
};

const pgTestUrl = process.env.TEST_PG_URL?.trim();
if (!pgTestUrl && process.env.PG_TESTS_REQUIRED === "1") {
  throw new Error("PG_TESTS_REQUIRED=1, mas TEST_PG_URL não está definida.");
}
const PG_TEST_GLOB = "server/**/*.pgdb.test.ts";

export default defineConfig({
  root: templateRoot,
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "server",
          environment: "node",
          include: ["server/**/*.test.ts", "server/**/*.spec.ts"],
          exclude: [...configDefaults.exclude, PG_TEST_GLOB],
        },
      },
      ...(pgTestUrl
        ? [
            {
              resolve: { alias },
              test: {
                name: "server-pg",
                environment: "node" as const,
                include: [PG_TEST_GLOB],
                globalSetup: [path.resolve(templateRoot, "server", "test-utils", "pgdb-global-setup.ts")],
                setupFiles: [path.resolve(templateRoot, "server", "test-utils", "pgdb-setup.ts")],
                testTimeout: 30_000,
                hookTimeout: 60_000,
              },
            },
          ]
        : []),
      {
        plugins: [react()],
        resolve: { alias },
        test: {
          name: "client",
          environment: "jsdom",
          include: ["client/**/*.test.tsx", "client/**/*.test.ts"],
          setupFiles: [path.resolve(templateRoot, "client", "src", "test", "setup.ts")],
        },
      },
    ],
  },
});
