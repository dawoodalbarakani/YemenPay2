import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  UseGuards,
  UnauthorizedException,
} from "@nestjs/common";
import type {
  YwspCreatePaymentRequest,
  YwspScenario,
} from "@yemenpay/ywsp-contracts";
import { PaymentsService } from "./payments.service";
import { HmacGuard } from "../security/hmac.guard";
import { AdminGuard } from "../security/admin.guard";
@Controller("v1")
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}
  @Get("health") health() {
    return { status: "ok", protocol: "YWSP", version: "1.0.0", sandbox: true };
  }
  @Post("payments")
  @UseGuards(HmacGuard)
  create(
    @Body() body: YwspCreatePaymentRequest,
    @Headers("idempotency-key") key: string,
  ) {
    return this.payments.create(body, key);
  }
  @Get("payments/:id") get(
    @Param("id") id: string,
    @Headers("x-ywsp-api-key") key: string,
  ) {
    this.authorize(key);
    return this.payments.get(id);
  }
  @Get("payments/by-reference/:reference") byReference(
    @Param("reference") reference: string,
    @Headers("x-ywsp-api-key") key: string,
  ) {
    this.authorize(key);
    return this.payments.getByReference(reference);
  }
  @Get("wallets/:id/balance") balance(
    @Param("id") id: string,
    @Query("merchant_id") merchantId: string,
    @Headers("x-ywsp-api-key") key: string,
  ) {
    this.authorize(key);
    return this.payments.balance(id, merchantId);
  }
  @Get("transactions") transactions(
    @Query("wallet_id") walletId: string,
    @Query("merchant_id") merchantId: string,
    @Headers("x-ywsp-api-key") key: string,
  ) {
    this.authorize(key);
    return this.payments.transactions(walletId, merchantId);
  }
  @Post("admin/statements/import")
  @UseGuards(AdminGuard)
  importStatement(
    @Body()
    body: {
      merchant_id: string;
      wallet_id: string;
      source_ref: string;
      rows: Array<{
        external_transaction_ref: string;
        amount: string;
        currency: string;
        direction: string;
        provider_status: string;
        occurred_at: string;
      }>;
    },
  ) {
    return this.payments.importStatement(body);
  }
  @Get("admin/statements")
  @UseGuards(AdminGuard)
  statementBatches(
    @Query("merchant_id") merchantId: string,
    @Query("wallet_id") walletId: string,
  ) {
    return this.payments.listStatementBatches(merchantId, walletId);
  }
  @Post("admin/payments/:id/refunds")
  @UseGuards(AdminGuard)
  refund(
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body() body: { amount?: string; reason?: string },
  ) {
    return this.payments.refund(id, key, body);
  }
  @Post("admin/payments/:id/disputes")
  @UseGuards(AdminGuard)
  openDispute(
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body()
    body: {
      amount?: string;
      reason_code?: string;
      description?: string;
      response_due_at?: string;
    },
  ) {
    return this.payments.openDispute(id, key, body);
  }
  @Get("admin/disputes")
  @UseGuards(AdminGuard)
  disputes(
    @Query("merchant_id") merchantId: string,
    @Query("status") status?: string,
  ) {
    return this.payments.listDisputes(merchantId, status);
  }
  @Get("admin/disputes/:id")
  @UseGuards(AdminGuard)
  dispute(@Param("id") id: string) {
    return this.payments.getDispute(id);
  }
  @Post("admin/disputes/:id/evidence")
  @UseGuards(AdminGuard)
  addDisputeEvidence(
    @Param("id") id: string,
    @Body()
    body: {
      evidence_type?: string;
      evidence_ref?: string;
      description?: string;
    },
  ) {
    return this.payments.addDisputeEvidence(id, body);
  }
  @Post("admin/disputes/:id/decision")
  @UseGuards(AdminGuard)
  decideDispute(
    @Param("id") id: string,
    @Body()
    body: { outcome?: "merchant_won" | "customer_won"; rationale?: string },
  ) {
    return this.payments.decideDispute(
      id,
      body?.outcome as "merchant_won" | "customer_won",
      body?.rationale ?? "",
    );
  }
  @Post("admin/disputes/:id/chargeback")
  @UseGuards(AdminGuard)
  chargeback(
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body() body: { rationale?: string },
  ) {
    return this.payments.postChargeback(id, key, body?.rationale ?? "");
  }
  @Post("admin/payments/:id/transition")
  @UseGuards(AdminGuard)
  transition(
    @Param("id") id: string,
    @Body() body: { status?: "succeeded" | "failed"; rationale?: string },
  ) {
    return this.payments.transition(
      id,
      body?.status as "succeeded" | "failed",
      body?.rationale ?? "",
    );
  }
  @Post("admin/simulations")
  @UseGuards(AdminGuard)
  configure(
    @Body()
    body: {
      merchant_id: string;
      scenario: YwspScenario;
      processing_delay_ms?: number;
      webhook_delay_ms?: number;
      webhook_delivery?: "once" | "twice" | "none";
    },
  ) {
    return this.payments.configure(body);
  }
  private authorize(key?: string) {
    if (!process.env.YWSP_API_KEY || key !== process.env.YWSP_API_KEY)
      throw new UnauthorizedException("Invalid YWSP API key");
  }
}
