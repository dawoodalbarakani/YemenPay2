import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/database/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgresql://yemenpay:yemenpay@localhost:5432/yemenpay",
  },
  strict: true,
  verbose: true,
});
