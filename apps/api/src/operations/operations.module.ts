import { Module } from "@nestjs/common";
import { OperatorApiKeyGuard } from "./operator-api-key.guard";
import { OperationsController } from "./operations.controller";
import { OperationsService } from "./operations.service";

@Module({
  controllers: [OperationsController],
  providers: [OperatorApiKeyGuard, OperationsService],
})
export class OperationsModule {}
