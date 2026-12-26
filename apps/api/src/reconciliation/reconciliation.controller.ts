import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiKeyGuard, MerchantRequest } from "../auth/api-key.guard";
import { ImportReconciliationDto } from "./dto/import-reconciliation.dto";
import { ReconciliationService } from "./reconciliation.service";

@Controller("reconciliation")
@UseGuards(ApiKeyGuard)
export class ReconciliationController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  private authorize(
    request: MerchantRequest,
    scope: "payments:read" | "payments:write",
  ) {
    if (!request.merchant.scopes.includes(scope))
      throw new ForbiddenException(`API key lacks ${scope} scope`);
  }

  @Post("batches")
  async import(
    @Req() request: MerchantRequest,
    @Body() body: ImportReconciliationDto,
  ) {
    this.authorize(request, "payments:write");
    return this.reconciliation.importBatch(
      request.merchant.id,
      request.merchant.apiKeyId,
      body,
    );
  }

  @Get("batches")
  async list(
    @Req() request: MerchantRequest,
    @Query("limit", new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    this.authorize(request, "payments:read");
    return this.reconciliation.listBatches(request.merchant.id, limit ?? 50);
  }

  @Get("batches/:id")
  async get(@Req() request: MerchantRequest, @Param("id") id: string) {
    this.authorize(request, "payments:read");
    return this.reconciliation.getBatch(request.merchant.id, id);
  }
}
