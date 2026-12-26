import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from "@nestjs/common";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { and, eq } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import { webhookEndpoints } from "../database/schema";
import { isPublicAddress } from "../common/public-address";

@Injectable()
export class WebhookEndpointService {
  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  private encryptionKey(): Buffer {
    const value = process.env.YEMENPAY_WEBHOOK_ENCRYPTION_KEY;
    if (!value)
      throw new InternalServerErrorException(
        "Webhook encryption key is not configured",
      );
    const key = Buffer.from(value, "base64");
    if (key.length !== 32)
      throw new InternalServerErrorException(
        "Webhook encryption key must be 32 bytes encoded as base64",
      );
    return key;
  }

  async create(merchantId: string, rawUrl: string, eventTypes: string[]) {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new BadRequestException("Webhook URL is invalid");
    }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      (url.port && url.port !== "443")
    )
      throw new BadRequestException(
        "Webhook URL must be a public HTTPS endpoint on port 443",
      );
    if (
      ["localhost", "localhost.localdomain"].includes(url.hostname) ||
      isIP(url.hostname)
    )
      throw new BadRequestException(
        "Webhook host must be a public DNS hostname",
      );
    const resolved = await lookup(url.hostname, { all: true });
    if (
      !resolved.length ||
      resolved.some((item) => !isPublicAddress(item.address))
    )
      throw new BadRequestException(
        "Webhook host resolves to a non-public IP address",
      );
    const allowed = new Set([
      "payment.succeeded",
      "payment.failed",
      "payment.expired",
    ]);
    if (!eventTypes.length || eventTypes.some((event) => !allowed.has(event)))
      throw new BadRequestException("Unsupported webhook event type");

    const secret = randomBytes(32).toString("base64url");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encryptionKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(secret, "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const [endpoint] = await this.db
      .insert(webhookEndpoints)
      .values({
        merchantId,
        url: url.toString(),
        eventTypes,
        secretCiphertext: ciphertext.toString("base64"),
        secretIv: iv.toString("hex"),
        secretTag: tag.toString("hex"),
        status: "active",
      })
      .returning({
        id: webhookEndpoints.id,
        url: webhookEndpoints.url,
        eventTypes: webhookEndpoints.eventTypes,
        status: webhookEndpoints.status,
        createdAt: webhookEndpoints.createdAt,
      });
    return { ...endpoint, signingSecret: secret };
  }

  async list(merchantId: string) {
    return this.db
      .select({
        id: webhookEndpoints.id,
        url: webhookEndpoints.url,
        eventTypes: webhookEndpoints.eventTypes,
        status: webhookEndpoints.status,
        createdAt: webhookEndpoints.createdAt,
      })
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.merchantId, merchantId),
          eq(webhookEndpoints.status, "active"),
        ),
      );
  }

  decryptSecret(endpoint: typeof webhookEndpoints.$inferSelect): string {
    if (!endpoint.secretCiphertext || !endpoint.secretIv || !endpoint.secretTag)
      throw new Error("Webhook signing secret is unavailable");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.encryptionKey(),
      Buffer.from(endpoint.secretIv, "hex"),
    );
    decipher.setAuthTag(Buffer.from(endpoint.secretTag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(endpoint.secretCiphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  }
}
