import { Request } from "express";
import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import { apiKeys, merchants } from "../database/schema";

export interface MerchantRequest extends Request {
  merchant: { id: string; apiKeyId: string; scopes: string[] };
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<MerchantRequest>();
    const header = request.headers["x-api-key"];
    const supplied = Array.isArray(header) ? header[0] : header;
    if (!supplied || supplied.length < 32 || supplied.length > 256)
      throw new UnauthorizedException("A valid API key is required");
    const keyHash = createHash("sha256").update(supplied).digest("hex");
    const [record] = await this.db
      .select({
        id: apiKeys.id,
        merchantId: apiKeys.merchantId,
        scopes: apiKeys.scopes,
      })
      .from(apiKeys)
      .innerJoin(merchants, eq(merchants.id, apiKeys.merchantId))
      .where(
        and(
          eq(apiKeys.keyHash, keyHash),
          eq(apiKeys.status, "active"),
          eq(merchants.status, "active"),
          or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
        ),
      )
      .limit(1);
    if (!record) throw new UnauthorizedException("Invalid or expired API key");
    request.merchant = {
      id: record.merchantId,
      apiKeyId: record.id,
      scopes: record.scopes,
    };
    await this.db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, record.id));
    return true;
  }
}
