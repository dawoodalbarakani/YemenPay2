import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from "@nestjs/common";
import { sql } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";

@Controller("health")
export class HealthController {
  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  /** Liveness: the process is running; no dependency checks. */
  @Get()
  getHealth(): { status: string; service: string } {
    return { status: "ok", service: "yemenpay-api" };
  }

  /** Readiness: only advertise readiness when the source-of-truth DB responds. */
  @Get("ready")
  async getReadiness(): Promise<{
    status: string;
    service: string;
    dependencies: { postgres: string };
  }> {
    try {
      await this.db.execute(sql`select 1`);
      return {
        status: "ready",
        service: "yemenpay-api",
        dependencies: { postgres: "ok" },
      };
    } catch {
      throw new ServiceUnavailableException({
        status: "not_ready",
        service: "yemenpay-api",
        dependencies: { postgres: "unavailable" },
      });
    }
  }
}
