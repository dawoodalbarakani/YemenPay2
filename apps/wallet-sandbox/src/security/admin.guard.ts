import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.YWSP_ADMIN_TOKEN,
      supplied = context
        .switchToHttp()
        .getRequest<Request>()
        .header("authorization");
    if (!expected || supplied !== `Bearer ${expected}`)
      throw new UnauthorizedException("Sandbox admin authentication required");
    return true;
  }
}
