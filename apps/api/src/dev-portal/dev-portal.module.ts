import { Module } from "@nestjs/common";
import { SqliteDevService } from "../database/sqlite-dev.service";
import { DevAuthService } from "./dev-auth.service";
import { DevPortalController } from "./dev-portal.controller";

@Module({
  controllers: [DevPortalController],
  providers: [SqliteDevService, DevAuthService],
})
export class DevPortalModule {}
