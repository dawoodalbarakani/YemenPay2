import { Module } from "@nestjs/common";
import { RoutingEngine } from "./routing-engine.service";
import { RoutingService } from "./routing.service";

@Module({
  providers: [RoutingEngine, RoutingService],
  exports: [RoutingEngine, RoutingService],
})
export class RoutingModule {}
