import { randomBytes, createHash } from "node:crypto";
import { Pool } from "pg";

const allowedScopes = new Set([
  "payments:review",
  "reconciliation:read",
  "reconciliation:review",
  "outbox:read",
  "webhooks:read",
]);

async function main() {
  const [operatorNameOrId, keyName, scopesArg] = process.argv.slice(2);
  if (!operatorNameOrId || !keyName || !scopesArg) {
    throw new Error(
      'Usage: pnpm --filter @yemenpay/api operator:key:create -- "Operator name or existing operator UUID" "Key name" "payments:review,reconciliation:read,reconciliation:review,outbox:read"',
    );
  }
  const scopes = [
    ...new Set(scopesArg.split(",").map((scope) => scope.trim())),
  ];
  if (!scopes.length || scopes.some((scope) => !allowedScopes.has(scope)))
    throw new Error("One or more operator scopes are invalid");
  const token = `ypo_${randomBytes(32).toString("base64url")}`;
  const keyHash = createHash("sha256").update(token).digest("hex");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const isOperatorId =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          operatorNameOrId,
        );
      let operatorId: string;
      if (isOperatorId) {
        const existing = await client.query(
          "SELECT id FROM operators WHERE id = $1 AND status = 'active' FOR UPDATE",
          [operatorNameOrId],
        );
        if (!existing.rowCount) throw new Error("Active operator not found");
        operatorId = existing.rows[0].id as string;
      } else {
        const operator = await client.query(
          "INSERT INTO operators (name) VALUES ($1) RETURNING id",
          [operatorNameOrId],
        );
        operatorId = operator.rows[0].id as string;
      }
      const insertedKey = await client.query(
        "INSERT INTO operator_api_keys (operator_id, name, key_prefix, key_hash, scopes) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id",
        [
          operatorId,
          keyName,
          token.slice(0, 12),
          keyHash,
          JSON.stringify(scopes),
        ],
      );
      await client.query(
        "INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, metadata) VALUES ('system', 'operator-admin-cli', 'operator.api_key.created', 'operator_api_key', $1, $2::jsonb)",
        [
          insertedKey.rows[0].id,
          JSON.stringify({ operatorId, keyName, scopes }),
        ],
      );
      await client.query("COMMIT");
      process.stdout.write(
        JSON.stringify({
          operatorId,
          keyName,
          scopes,
          apiKey: token,
          warning: "Store this key securely. It will not be shown again.",
        }) + "\n",
      );
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : "Operator key provisioning failed"}\n`,
  );
  process.exitCode = 1;
});
