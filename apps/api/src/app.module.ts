import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DatabaseModule } from "./database/database.module";
import { HealthModule } from "./health/health.module";
import { ProvidersModule } from "./providers/providers.module";
import { RoutingModule } from "./routing/routing.module";
import { PaymentsModule } from "./payments/payments.module";
import { ReconciliationModule } from "./reconciliation/reconciliation.module";
import { OperationsModule } from "./operations/operations.module";
import { DevPortalModule } from "./dev-portal/dev-portal.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    HealthModule,
    ProvidersModule,
    RoutingModule,
    PaymentsModule,
    ReconciliationModule,
    OperationsModule,
    DevPortalModule,
  ],
})
export class AppModule {}
