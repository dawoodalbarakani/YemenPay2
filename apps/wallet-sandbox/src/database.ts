import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { Pool, PoolClient, QueryResult, QueryResultRow } from "pg";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
@Injectable()
export class Database implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(Database.name);
  private readonly pool?: Pool = process.env.YWSP_DATABASE_URL
    ? new Pool({
        connectionString: process.env.YWSP_DATABASE_URL,
        max: 10,
        application_name: "yemenpay-wallet-sandbox",
      })
    : undefined;
  async onModuleInit(): Promise<void> {
    if (!this.pool) {
      this.logger.warn(
        "[AI Studio] YWSP_DATABASE_URL not configured — running wallet-sandbox with offline stub",
      );
      return;
    }
    await this.pool.query(
      await readFile(join(process.cwd(), "drizzle/0001_init.sql"), "utf8"),
    );
    await this.pool.query(
      await readFile(
        join(process.cwd(), "drizzle/0002_reconciliation_refunds.sql"),
        "utf8",
      ),
    );
    await this.pool.query(
      await readFile(
        join(process.cwd(), "drizzle/0003_disputes_chargebacks.sql"),
        "utf8",
      ),
    );
    await this.pool.query(
      "INSERT INTO ywsp_wallets(id,merchant_id,currency,available_balance) VALUES('wallet_demo_001','merchant_demo_001','YER',100000000) ON CONFLICT(id) DO NOTHING",
    );
  }
  async onModuleDestroy(): Promise<void> {
    if (this.pool) await this.pool.end();
  }
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    values: unknown[] = [],
  ): Promise<QueryResult<T>> {
    if (!this.pool) {
      return Promise.reject(
        new Error(
          "Database offline — configure YWSP_DATABASE_URL to use wallet-sandbox",
        ),
      );
    }
    return this.pool.query<T>(sql, values);
  }
  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    if (!this.pool) {
      throw new Error(
        "Database offline — configure YWSP_DATABASE_URL to use wallet-sandbox",
      );
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
