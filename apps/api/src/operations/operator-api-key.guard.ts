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
import { operatorApiKeys, operators } from "../database/schema";

export interface OperatorRequest extends Request {
  operator: { id: string; apiKeyId: string; scopes: string[] };
}

@Injectable()
export class OperatorApiKeyGuard implements CanActivate {
  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<OperatorRequest>();
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7).trim()
      : "";
    if (!token || token.length < 32 || token.length > 256)
      throw new UnauthorizedException(
        "A valid operator bearer key is required",
      );
    const keyHash = createHash("sha256").update(token).digest("hex");
    const [record] = await this.db
      .select({
        id: operatorApiKeys.id,
        operatorId: operatorApiKeys.operatorId,
        scopes: operatorApiKeys.scopes,
      })
      .from(operatorApiKeys)
      .innerJoin(operators, eq(operators.id, operatorApiKeys.operatorId))
      .where(
        and(
          eq(operatorApiKeys.keyHash, keyHash),
          eq(operatorApiKeys.status, "active"),
          eq(operators.status, "active"),
          or(
            isNull(operatorApiKeys.expiresAt),
            gt(operatorApiKeys.expiresAt, new Date()),
          ),
        ),
      )
      .limit(1);
    if (!record)
      throw new UnauthorizedException("Invalid or expired operator key");
    request.operator = {
      id: record.operatorId,
      apiKeyId: record.id,
      scopes: record.scopes,
    };
    await this.db
      .update(operatorApiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(operatorApiKeys.id, record.id));
    return true;
  }
}
