import {
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
  RawBodyRequest,
  Req,
} from "@nestjs/common";
import { Request } from "express";
import { ProviderWebhookService } from "./provider-webhook.service";

@Controller("provider-webhooks")
export class ProviderWebhookController {
  constructor(private readonly webhooks: ProviderWebhookService) {}

  @Post(":providerAccountId")
  @HttpCode(200)
  receive(
    @Param("providerAccountId") providerAccountId: string,
    @Headers() headers: Record<string, string>,
    @Req() request: RawBodyRequest<Request>,
  ) {
    if (!request.rawBody) throw new Error("Raw webhook body is unavailable");
    return this.webhooks.receive(providerAccountId, headers, request.rawBody);
  }
}
