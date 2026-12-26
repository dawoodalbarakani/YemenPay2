import { createHmac, timingSafeEqual } from "node:crypto";
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
@Injectable()
export class HmacGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<Request & { rawBody?: Buffer }>();
    const timestamp = req.header("x-ywsp-timestamp"),
      signature = req.header("x-ywsp-signature"),
      secret = process.env.YWSP_API_SECRET;
    if (
      !secret ||
      !timestamp ||
      !signature ||
      !/^\d{10,13}$/.test(timestamp) ||
      !/^[a-f0-9]{64}$/i.test(signature)
    )
      throw new UnauthorizedException("Invalid YWSP authentication headers");
    const seconds = Number(
      timestamp.length === 13
        ? Math.floor(Number(timestamp) / 1000)
        : timestamp,
    );
    if (
      !Number.isSafeInteger(seconds) ||
      Math.abs(Date.now() / 1000 - seconds) > 300
    )
      throw new UnauthorizedException("YWSP timestamp outside allowed window");
    if (!req.rawBody)
      throw new UnauthorizedException("Raw request body unavailable");
    const expected = createHmac("sha256", secret)
        .update(timestamp + ".")
        .update(req.rawBody)
        .digest(),
      supplied = Buffer.from(signature, "hex");
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(expected, supplied)
    )
      throw new UnauthorizedException("Invalid YWSP signature");
    return true;
  }
}
