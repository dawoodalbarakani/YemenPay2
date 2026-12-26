import { Pool } from "pg";

type QueueRow = {
  pending: string;
  processing: string;
  dead: string;
  oldest_pending_seconds: string | null;
  stale_processing: string;
};

type AttemptRow = {
  submitted: string;
  pending: string;
  unknown: string;
  unknown_over_5m: string;
};

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required");
  }

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 5_000,
  });

  try {
    const [queueResult, attemptResult] = await Promise.all([
      pool.query<QueueRow>(`
        SELECT
          count(*) FILTER (WHERE status = 'pending')::text AS pending,
          count(*) FILTER (WHERE status = 'processing')::text AS processing,
          count(*) FILTER (WHERE status = 'dead')::text AS dead,
          floor(extract(epoch FROM (now() - min(created_at)
            FILTER (WHERE status = 'pending'))))::text AS oldest_pending_seconds,
          count(*) FILTER (
            WHERE status = 'processing'
              AND locked_at < now() - interval '2 minutes'
          )::text AS stale_processing
        FROM transactional_outbox
      `),
      pool.query<AttemptRow>(`
        SELECT
          count(*) FILTER (WHERE status = 'submitted')::text AS submitted,
          count(*) FILTER (WHERE status = 'pending')::text AS pending,
          count(*) FILTER (WHERE status = 'unknown')::text AS unknown,
          count(*) FILTER (
            WHERE status = 'unknown'
              AND updated_at < now() - interval '5 minutes'
          )::text AS unknown_over_5m
        FROM payment_attempts
      `),
    ]);

    const report = {
      generatedAt: new Date().toISOString(),
      outbox: queueResult.rows[0],
      unresolvedAttempts: attemptResult.rows[0],
    };

    if (process.argv.includes("--json")) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else {
      const q = report.outbox;
      const a = report.unresolvedAttempts;
      process.stdout.write(
        [
          "YemenPay operational health",
          `Generated: ${report.generatedAt}`,
          "",
          "Transactional outbox",
          `  Pending: ${q.pending}`,
          `  Processing: ${q.processing}`,
          `  Dead-letter: ${q.dead}`,
          `  Stale processing (>2m): ${q.stale_processing}`,
          `  Oldest pending age: ${q.oldest_pending_seconds ?? "n/a"} seconds`,
          "",
          "Unresolved payment attempts",
          `  Submitted: ${a.submitted}`,
          `  Pending: ${a.pending}`,
          `  Unknown: ${a.unknown}`,
          `  Unknown older than 5m: ${a.unknown_over_5m}`,
          "",
          "This report contains aggregate counts only; it does not resolve or retry payments.",
        ].join("\n") + "\n",
      );
    }

    const hasCriticalQueue =
      Number(report.outbox.dead) > 0 ||
      Number(report.outbox.stale_processing) > 0;
    const hasStaleUnknown =
      Number(report.unresolvedAttempts.unknown_over_5m) > 0;
    if (hasCriticalQueue || hasStaleUnknown) process.exitCode = 2;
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
