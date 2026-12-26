import { createHash } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "../src/database/schema";
import { apiKeys, merchants } from "../src/database/schema";

async function main() {
  const [merchantId, name = "default"] = process.argv.slice(2);
  const secret = process.env.YEMENPAY_NEW_API_KEY;
  if (!merchantId || !secret || secret.length < 40)
    throw new Error(
      "Provide merchant ID and YEMENPAY_NEW_API_KEY (at least 40 characters)",
    );
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const db = drizzle(pool, { schema });
    const [merchant] = await db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.id, merchantId))
      .limit(1);
    if (!merchant) throw new Error("Merchant not found");
    await db
      .insert(apiKeys)
      .values({
        merchantId,
        name,
        keyPrefix: secret.slice(0, 16),
        keyHash: createHash("sha256").update(secret).digest("hex"),
        scopes: ["payments:write", "payments:read"],
      });
    process.stdout.write(
      "API key hash stored. The supplied key was not logged.\n",
    );
  } finally {
    await pool.end();
  }
}
void main().catch((error) => {
  process.stderr.write(
    (error instanceof Error ? error.message : String(error)) + "\n",
  );
  process.exitCode = 1;
});
