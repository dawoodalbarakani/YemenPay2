import { Pool } from "pg";

async function main() {
  const [action, targetId, reasonArg] = process.argv.slice(2);
  const reason = reasonArg?.trim();
  if (
    !["revoke-key", "suspend-operator"].includes(action) ||
    !targetId ||
    !reason ||
    reason.length < 20
  ) {
    throw new Error(
      'Usage: pnpm --filter @yemenpay/api operator:manage -- revoke-key <key-id> "Reason with at least 20 characters" | suspend-operator <operator-id> "Reason with at least 20 characters"',
    );
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      targetId,
    )
  ) {
    throw new Error("Target ID must be a UUID");
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (action === "revoke-key") {
        const result = await client.query(
          "UPDATE operator_api_keys SET status = 'revoked' WHERE id = $1 AND status = 'active' RETURNING id, operator_id",
          [targetId],
        );
        if (!result.rowCount) throw new Error("Active operator key not found");
        await client.query(
          "INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, metadata) VALUES ('system', 'operator-admin-cli', 'operator.api_key.revoked', 'operator_api_key', $1, $2::jsonb)",
          [
            targetId,
            JSON.stringify({ operatorId: result.rows[0].operator_id, reason }),
          ],
        );
      } else {
        const result = await client.query(
          "UPDATE operators SET status = 'suspended' WHERE id = $1 AND status = 'active' RETURNING id",
          [targetId],
        );
        if (!result.rowCount) throw new Error("Active operator not found");
        await client.query(
          "UPDATE operator_api_keys SET status = 'revoked' WHERE operator_id = $1 AND status = 'active'",
          [targetId],
        );
        await client.query(
          "INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, metadata) VALUES ('system', 'operator-admin-cli', 'operator.suspended', 'operator', $1, $2::jsonb)",
          [targetId, JSON.stringify({ reason, allKeysRevoked: true })],
        );
      }
      await client.query("COMMIT");
      process.stdout.write(
        "Operator credential action completed and audited.\n",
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
    `${error instanceof Error ? error.message : "Operator management failed"}\n`,
  );
  process.exitCode = 1;
});
