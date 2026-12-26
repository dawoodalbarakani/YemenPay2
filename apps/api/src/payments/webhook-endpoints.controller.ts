import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { IsArray, IsIn, IsString, IsUrl } from "class-validator";
import { ApiKeyGuard, MerchantRequest } from "../auth/api-key.guard";
import { WebhookEndpointService } from "./webhook-endpoint.service";

class CreateWebhookEndpointDto {
  @IsString()
  @IsUrl({ protocols: ["https"], require_protocol: true })
  url!: string;
  @IsArray()
  @IsIn(["payment.succeeded", "payment.failed", "payment.expired"], {
    each: true,
  })
  eventTypes!: string[];
}

@Controller("webhook-endpoints")
@UseGuards(ApiKeyGuard)
export class WebhookEndpointsController {
  constructor(private readonly endpoints: WebhookEndpointService) {}
  @Post() create(
    @Req() request: MerchantRequest,
    @Body() body: CreateWebhookEndpointDto,
  ) {
    if (!request.merchant.scopes.includes("payments:write"))
      throw new ForbiddenException("API key lacks webhook management scope");
    return this.endpoints.create(
      request.merchant.id,
      body.url,
      body.eventTypes,
    );
  }
  @Get() list(@Req() request: MerchantRequest) {
    return this.endpoints.list(request.merchant.id);
  }
}
