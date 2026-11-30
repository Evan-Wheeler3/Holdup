import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    globalSetup: ["test/global-setup.ts"],
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5432/holdup_test",
      CREDENTIALS_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      APP_SECRET: "test-app-secret-not-for-production",
      OWNER_EMAIL: "owner@example.com",
      STORAGE_DIR: "/tmp/holdup-test-storage",
      PUBLIC_BASE_URL: "http://localhost:8787",
      IMAP_TRUSTED_AUTHSERV: "mx.google.com",
    },
  },
});
