import { Module } from "@nestjs/common";
import { Database } from "./database";
import { PaymentsController } from "./payments/payments.controller";
import { PaymentsService } from "./payments/payments.service";
import { AdminGuard } from "./security/admin.guard";
import { HmacGuard } from "./security/hmac.guard";
import { WebhookDeliveryController } from "./webhooks/webhook-delivery.controller";
import { WebhookDeliveryService } from "./webhooks/webhook-delivery.service";
@Module({
  controllers: [PaymentsController, WebhookDeliveryController],
  providers: [
    Database,
    PaymentsService,
    AdminGuard,
    HmacGuard,
    WebhookDeliveryService,
  ],
})
export class AppModule {}
