import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { eq, lt } from "drizzle-orm";
import { SqliteDevService } from "../database/sqlite-dev.service";
import {
  sqliteAdminCredentials,
  sqliteAuditLogs,
  sqliteSessions,
} from "../database/sqlite-schema";

export interface AdminSession {
  actor: string;
  role: string;
  expiresAt: string;
}

@Injectable()
export class DevAuthService {
  constructor(private readonly sqlite: SqliteDevService) {}

  private envPasscode(): string {
    return process.env.YEMENPAY_ADMIN_PASSCODE?.trim() ?? "";
  }

  private hashPassword(password: string, saltHex: string): string {
    return scryptSync(password, Buffer.from(saltHex, "hex"), 64).toString(
      "hex",
    );
  }

  private hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  async getStatus(): Promise<{
    needsSetup: boolean;
    usesEnvPasscode: boolean;
    adminEmail: string | null;
  }> {
    const envCode = this.envPasscode();
    if (envCode) {
      return {
        needsSetup: false,
        usesEnvPasscode: true,
        adminEmail: "admin@yemenpay.local",
      };
    }
    const creds = await this.sqlite.db
      .select({ email: sqliteAdminCredentials.email })
      .from(sqliteAdminCredentials)
      .limit(1);
    return {
      needsSetup: creds.length === 0,
      usesEnvPasscode: false,
      adminEmail: creds[0]?.email ?? null,
    };
  }

  async setupFirstAdmin(
    emailInput: string,
    passwordInput: string,
  ): Promise<{
    token: string;
    actor: string;
    role: string;
    expiresAt: string;
  }> {
    if (this.envPasscode()) {
      throw new ConflictException(
        "Admin passcode is managed via YEMENPAY_ADMIN_PASSCODE",
      );
    }
    const existing = await this.sqlite.db
      .select({ id: sqliteAdminCredentials.id })
      .from(sqliteAdminCredentials)
      .limit(1);
    if (existing.length > 0) {
      throw new ConflictException("Super admin account is already configured");
    }

    const email = (emailInput ?? "").trim().toLowerCase();
    const password = passwordInput ?? "";
    if (!email || !email.includes("@") || email.length > 160) {
      throw new BadRequestException("Valid admin email is required");
    }
    if (password.length < 8 || password.length > 128) {
      throw new BadRequestException(
        "Password must be between 8 and 128 characters",
      );
    }

    const salt = randomBytes(16).toString("hex");
    const passwordHash = this.hashPassword(password, salt);
    const now = new Date().toISOString();

    await this.sqlite.db.insert(sqliteAdminCredentials).values({
      id: "admin_primary",
      email,
      passwordHash,
      salt,
      createdAt: now,
    });

    await this.sqlite.db.insert(sqliteAuditLogs).values({
      id: `aud_${randomUUID().slice(0, 8)}`,
      actor: email,
      action: "admin.claimed",
      entityType: "admin_credentials",
      entityId: "admin_primary",
      reason: "Initial super admin credential configured on first run",
      createdAt: now,
    });

    return this.createSession(email, "super_admin");
  }

  async login(passwordInput: string): Promise<{
    token: string;
    actor: string;
    role: string;
    expiresAt: string;
  }> {
    const password = passwordInput ?? "";
    if (!password) {
      throw new BadRequestException("Password is required");
    }

    const envCode = this.envPasscode();
    if (envCode) {
      const a = Buffer.from(password, "utf8");
      const b = Buffer.from(envCode, "utf8");
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new UnauthorizedException("Invalid admin credentials");
      }
      return this.createSession("admin@yemenpay.local", "super_admin");
    }

    const [cred] = await this.sqlite.db
      .select()
      .from(sqliteAdminCredentials)
      .limit(1);
    if (!cred) {
      throw new UnauthorizedException(
        "Super admin account has not been configured yet",
      );
    }

    const candidateHash = this.hashPassword(password, cred.salt);
    const a = Buffer.from(candidateHash, "hex");
    const b = Buffer.from(cred.passwordHash, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException("Invalid admin credentials");
    }

    return this.createSession(cred.email, "super_admin");
  }

  private async createSession(
    actor: string,
    role: string,
  ): Promise<{
    token: string;
    actor: string;
    role: string;
    expiresAt: string;
  }> {
    const now = new Date();
    await this.sqlite.db
      .delete(sqliteSessions)
      .where(lt(sqliteSessions.expiresAt, now.toISOString()));

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(now.getTime() + 12 * 3_600_000).toISOString();
    await this.sqlite.db.insert(sqliteSessions).values({
      id: `ses_${randomUUID().slice(0, 10)}`,
      tokenHash: this.hashToken(token),
      actor,
      role,
      expiresAt,
      createdAt: now.toISOString(),
    });
    return { token, actor, role, expiresAt };
  }

  async verifyAuthorization(authHeader?: string): Promise<AdminSession> {
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedException("Missing bearer session token");
    }
    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      throw new UnauthorizedException("Missing bearer session token");
    }
    const [session] = await this.sqlite.db
      .select()
      .from(sqliteSessions)
      .where(eq(sqliteSessions.tokenHash, this.hashToken(token)))
      .limit(1);
    if (!session) {
      throw new UnauthorizedException("Invalid or expired admin session");
    }
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      await this.sqlite.db
        .delete(sqliteSessions)
        .where(eq(sqliteSessions.id, session.id));
      throw new UnauthorizedException("Admin session expired");
    }
    return {
      actor: session.actor,
      role: session.role,
      expiresAt: session.expiresAt,
    };
  }

  async logout(authHeader?: string): Promise<{ ok: true }> {
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.slice("Bearer ".length).trim();
      if (token) {
        await this.sqlite.db
          .delete(sqliteSessions)
          .where(eq(sqliteSessions.tokenHash, this.hashToken(token)));
      }
    }
    return { ok: true };
  }
}
