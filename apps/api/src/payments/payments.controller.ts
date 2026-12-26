import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiKeyGuard, MerchantRequest } from "../auth/api-key.guard";
import { RoutingService } from "../routing/routing.service";
import { CreatePaymentDto } from "./dto/create-payment.dto";
import { PaymentCoreService } from "./payment-core.service";

@Controller("payments")
@UseGuards(ApiKeyGuard)
export class PaymentsController {
  constructor(
    private readonly payments: PaymentCoreService,
    private readonly routing: RoutingService,
  ) {}

  @Post()
  @HttpCode(202)
  async create(
    @Req() request: MerchantRequest,
    @Headers("idempotency-key") idempotencyKey: string,
    @Body() body: CreatePaymentDto,
  ) {
    if (!request.merchant.scopes.includes("payments:write"))
      throw new ForbiddenException("API key lacks payments:write scope");
    if (!idempotencyKey)
      throw new BadRequestException("Idempotency-Key header is required");
    const created = await this.payments.createIntent({
      merchantId: request.merchant.id,
      amount: BigInt(body.amount),
      currency: body.currency,
      description: body.description,
      metadata: body.metadata,
      idempotencyKey,
      requestContext: {
        interactionMode: body.interactionMode,
        requestedProviderAccountId: body.requestedProviderAccountId ?? null,
        returnUrl: body.returnUrl ?? null,
      },
    });
    if (created.replayed && created.intent.status !== "created")
      return {
        id: created.intent.id,
        status: created.intent.status,
        replayed: true,
      };

    const decision = await this.routing.decide({
      merchantId: request.merchant.id,
      paymentIntentId: created.intent.id,
      interactionMode: body.interactionMode,
      requestedProviderAccountId: body.requestedProviderAccountId,
    });
    if (
      decision.outcome !== "selected" ||
      !decision.selectedProviderAccountId
    ) {
      await this.payments.rejectIntentBeforeAttempt(
        created.intent.id,
        request.merchant.id,
        decision.reasonCode,
      );
      return {
        id: created.intent.id,
        status: "failed",
        routing: decision.reasonCode,
      };
    }
    const attempt = await this.payments.createAttempt({
      merchantId: request.merchant.id,
      paymentIntentId: created.intent.id,
      providerAccountId: decision.selectedProviderAccountId,
      requestSnapshot: {
        interactionMode: body.interactionMode,
        returnUrl: body.returnUrl ?? null,
      },
    });
    return {
      id: created.intent.id,
      attemptId: attempt.id,
      status: "processing",
      routing: decision.reasonCode,
    };
  }

  @Post(":id/cancel")
  async cancel(@Req() request: MerchantRequest, @Param("id") id: string) {
    if (!request.merchant.scopes.includes("payments:write"))
      throw new ForbiddenException("API key lacks payments:write scope");
    return this.payments.cancelIntent(request.merchant.id, id);
  }

  @Get(":id")
  async get(@Req() request: MerchantRequest, @Param("id") id: string) {
    if (!request.merchant.scopes.includes("payments:read"))
      throw new ForbiddenException("API key lacks payments:read scope");
    return this.payments.getIntent(request.merchant.id, id);
  }
}
