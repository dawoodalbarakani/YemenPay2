import { Module } from "@nestjs/common";
import { PaymentCoreService } from "./payment-core.service";
import { PaymentsController } from "./payments.controller";
import { AuthModule } from "../auth/auth.module";
import { RoutingModule } from "../routing/routing.module";
import { ProvidersModule } from "../providers/providers.module";
import { OutboxDispatcher } from "./outbox-dispatcher.service";
import { ProviderWebhookController } from "./provider-webhook.controller";
import { ProviderWebhookService } from "./provider-webhook.service";
import { WebhookEndpointService } from "./webhook-endpoint.service";
import { WebhookDeliveryService } from "./webhook-delivery.service";
import { WebhookEndpointsController } from "./webhook-endpoints.controller";

@Module({
  imports: [AuthModule, RoutingModule, ProvidersModule],
  controllers: [
    PaymentsController,
    ProviderWebhookController,
    WebhookEndpointsController,
  ],
  providers: [
    PaymentCoreService,
    OutboxDispatcher,
    ProviderWebhookService,
    WebhookEndpointService,
    WebhookDeliveryService,
  ],
  exports: [PaymentCoreService],
})
export class PaymentsModule {}
