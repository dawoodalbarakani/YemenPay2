import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import {
  GenericHttpProviderAdapter,
  GenericProviderConfig,
} from "./generic-http-provider.adapter";
import { ProviderAdapter } from "./provider-adapter.interface";
import { YwspSandboxProviderAdapter } from "./ywsp-sandbox-provider.adapter";

@Injectable()
export class ProviderRegistry implements OnModuleInit {
  private readonly logger = new Logger(ProviderRegistry.name);

  onModuleInit(): void {
    const sandboxUrl = process.env.YWSP_PROVIDER_SANDBOX_URL?.trim();
    if (sandboxUrl) {
      if (process.env.NODE_ENV === "production") {
        this.logger.warn(
          "Skipping YWSP sandbox adapter: cannot be registered in production",
        );
      } else {
        const apiKey = process.env.YWSP_PROVIDER_API_KEY?.trim() ?? "";
        const apiSecret = process.env.YWSP_PROVIDER_API_SECRET?.trim() ?? "";
        const walletId = process.env.YWSP_PROVIDER_WALLET_ID?.trim() ?? "";
        if (!apiKey || !apiSecret || !walletId) {
          this.logger.warn(
            "Skipping YWSP sandbox adapter: YWSP_PROVIDER_API_KEY, YWSP_PROVIDER_API_SECRET, and YWSP_PROVIDER_WALLET_ID are required",
          );
        } else {
          try {
            this.register(
              new YwspSandboxProviderAdapter({
                baseUrl: sandboxUrl,
                apiKey,
                apiSecret,
                walletId,
              }),
            );
            this.logger.warn("Registered local-only YWSP sandbox adapter");
          } catch (error) {
            this.logger.warn(
              `Skipping YWSP sandbox adapter: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      }
    }
    const raw = process.env.YEMENPAY_PROVIDER_ADAPTERS?.trim();
    if (!raw) return;
    try {
      const configs = JSON.parse(raw) as GenericProviderConfig[];
      if (!Array.isArray(configs)) {
        this.logger.warn(
          "Skipping YEMENPAY_PROVIDER_ADAPTERS: expected a JSON array",
        );
        return;
      }
      for (const config of configs) {
        this.register(new GenericHttpProviderAdapter(config));
        this.logger.log(`Configured provider adapter: ${config.code}`);
      }
    } catch (error) {
      this.logger.warn(
        `Skipping YEMENPAY_PROVIDER_ADAPTERS: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  private readonly adapters = new Map<string, ProviderAdapter>();

  register(adapter: ProviderAdapter): void {
    const code = adapter.code.trim().toLowerCase();
    if (!code) throw new Error("Provider adapter code cannot be empty");
    if (this.adapters.has(code)) {
      throw new Error(`Provider adapter already registered: ${code}`);
    }
    this.adapters.set(code, adapter);
  }

  get(code: string): ProviderAdapter | undefined {
    return this.adapters.get(code.trim().toLowerCase());
  }

  list(): readonly ProviderAdapter[] {
    return [...this.adapters.values()];
  }
}
