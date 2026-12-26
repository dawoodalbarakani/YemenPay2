import { ProviderRegistry } from "./provider-registry.service";
import { ProviderAdapter } from "./provider-adapter.interface";

describe("ProviderRegistry", () => {
  const adapter: ProviderAdapter = {
    code: "wallet_a",
    interactionMode: "direct_api",
    createPayment: jest.fn(),
  };

  it("registers and resolves adapters by normalized code", () => {
    const registry = new ProviderRegistry();
    registry.register(adapter);
    expect(registry.get(" WALLET_A ")).toBe(adapter);
    expect(registry.list()).toEqual([adapter]);
  });

  it("rejects duplicate adapter codes", () => {
    const registry = new ProviderRegistry();
    registry.register(adapter);
    expect(() => registry.register(adapter)).toThrow(
      "Provider adapter already registered: wallet_a",
    );
  });

  it("rejects empty adapter codes", () => {
    const registry = new ProviderRegistry();
    expect(() => registry.register({ ...adapter, code: "  " })).toThrow(
      "Provider adapter code cannot be empty",
    );
  });
});
