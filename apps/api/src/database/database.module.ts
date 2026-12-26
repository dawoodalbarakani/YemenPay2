import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { drizzle, NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { DATABASE } from "./database.constants";
import * as schema from "./schema";

function createOfflineDatabaseStub(): NodePgDatabase<typeof schema> {
  const unavailable = () =>
    new ServiceUnavailableException(
      "Database offline — configure DATABASE_URL to enable PostgreSQL-backed endpoints",
    );
  const queryMethods = new Set([
    "select",
    "selectDistinct",
    "selectDistinctOn",
    "insert",
    "update",
    "delete",
    "with",
    "refreshMaterializedView",
  ]);
  return new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop === "symbol") {
          return undefined;
        }
        if (prop === "execute" || prop === "transaction") {
          return async () => {
            throw unavailable();
          };
        }
        if (queryMethods.has(prop)) {
          return () => {
            throw unavailable();
          };
        }
        return undefined;
      },
    },
  ) as unknown as NodePgDatabase<typeof schema>;
}

@Injectable()
class DatabaseLifecycle implements OnModuleDestroy {
  constructor(
    @Inject(DATABASE) private readonly database: NodePgDatabase<typeof schema>,
  ) {}

  async onModuleDestroy(): Promise<void> {
    const pool = (
      this.database as NodePgDatabase<typeof schema> & { $client?: Pool }
    ).$client;
    if (pool && typeof pool.end === "function") {
      await pool.end();
    }
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      useFactory: () => {
        const logger = new Logger(DatabaseModule.name);
        const connectionString = process.env.DATABASE_URL;
        if (!connectionString) {
          logger.warn(
            "[AI Studio] DATABASE_URL not configured — running with offline database stub",
          );
          return createOfflineDatabaseStub();
        }
        try {
          const pool = new Pool({
            connectionString,
            max: 10,
            connectionTimeoutMillis: 5_000,
            idleTimeoutMillis: 30_000,
          });
          return drizzle(pool, { schema });
        } catch (error) {
          logger.warn(
            `[AI Studio] Failed to initialize PostgreSQL pool — running with offline stub: ${error instanceof Error ? error.message : String(error)}`,
          );
          return createOfflineDatabaseStub();
        }
      },
    },
    DatabaseLifecycle,
  ],
  exports: [DATABASE],
})
export class DatabaseModule {}
