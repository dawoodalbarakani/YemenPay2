import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { AdminGuard } from "../security/admin.guard";
import { WebhookDeliveryService } from "./webhook-delivery.service";

@Controller("v1/admin/webhook-deliveries")
@UseGuards(AdminGuard)
export class WebhookDeliveryController {
  constructor(private readonly deliveries: WebhookDeliveryService) {}

  @Get()
  async list(@Query("status") status?: string, @Query("limit") limit?: string) {
    try {
      return await this.deliveries.list(status, limit ? Number(limit) : 50);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : "Invalid filter",
      );
    }
  }

  @Post(":id/replay")
  replay(
    @Param("id", ParseIntPipe) id: number,
    @Body() body: { rationale?: string },
  ) {
    if (
      !body ||
      typeof body.rationale !== "string" ||
      body.rationale.trim().length < 10
    )
      throw new BadRequestException(
        "Replay rationale must contain at least 10 characters",
      );
    return this.deliveries.retry(id, body.rationale).catch((error) => {
      throw new BadRequestException(
        error instanceof Error ? error.message : "Replay rejected",
      );
    });
  }
}
