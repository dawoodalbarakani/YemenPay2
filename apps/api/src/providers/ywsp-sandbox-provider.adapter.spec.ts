import { createHmac } from "node:crypto";
import { YwspSandboxProviderAdapter } from "./ywsp-sandbox-provider.adapter";
describe("YwspSandboxProviderAdapter", () => {
  const config = {
    baseUrl: "http://127.0.0.1:4010",
    apiKey: "sandbox-api-key",
    apiSecret: "sandbox-api-secret",
    walletId: "wallet_demo_001",
  };
  afterEach(() => jest.restoreAllMocks());
  it("rejects non-loopback URLs", () => {
    expect(
      () =>
        new YwspSandboxProviderAdapter({
          ...config,
          baseUrl: "http://example.com",
        }),
    ).toThrow("local loopback");
  });
  it("signs the exact raw request body with timestamp prefix", async () => {
    const adapter = new YwspSandboxProviderAdapter(config);
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValue(
        new Response(
          JSON.stringify({ id: "ywsp_pay_123", status: "succeeded" }),
          { status: 200 },
        ),
      );
    await adapter.createPayment({
      paymentIntentId: "intent_123",
      merchantId: "merchant_demo_001",
      amountMinor: "1200",
      currency: "YER",
      idempotencyKey: "attempt_12345678",
    });
    const [url, init] = fetchMock.mock.calls[0];
    const body = String(init?.body);
    const headers = new Headers(init?.headers);
    const timestamp = headers.get("x-ywsp-timestamp");
    expect(String(url)).toBe("http://127.0.0.1:4010/v1/payments");
    expect(JSON.parse(body)).toMatchObject({
      merchant_id: "merchant_demo_001",
      wallet_id: "wallet_demo_001",
      client_reference: "attempt_12345678",
      amount: "1200",
      currency: "YER",
    });
    expect(headers.get("x-ywsp-signature")).toBe(
      createHmac("sha256", config.apiSecret)
        .update(timestamp + "." + body)
        .digest("hex"),
    );
  });
  it("uses the stable attempt ID as the query reference after ambiguous submission", () => {
    const adapter = new YwspSandboxProviderAdapter(config);
    expect(adapter.initialQueryReference!("attempt_12345678")).toBe(
      "attempt_12345678",
    );
  });

  it("queries the sandbox by client reference", async () => {
    const adapter = new YwspSandboxProviderAdapter(config);
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValue(
        new Response(
          JSON.stringify({ id: "ywsp_pay_123", status: "succeeded" }),
          { status: 200 },
        ),
      );
    await expect(
      adapter.queryPayment("attempt_12345678"),
    ).resolves.toMatchObject({
      status: "succeeded",
      providerReference: "ywsp_pay_123",
    });
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "http://127.0.0.1:4010/v1/payments/by-reference/attempt_12345678",
    );
  });

  it("verifies timestamped webhook signatures and rejects stale signatures", async () => {
    const adapter = new YwspSandboxProviderAdapter(config);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = Buffer.from('{"event_id":"evt_1"}');
    const signature = createHmac("sha256", config.apiSecret)
      .update(timestamp + "." + body.toString())
      .digest("hex");
    expect(
      await adapter.verifyWebhook!(
        { "x-ywsp-timestamp": timestamp, "x-ywsp-signature": signature },
        body,
      ),
    ).toBe(true);
    expect(
      await adapter.verifyWebhook!(
        { "x-ywsp-timestamp": "1000000000", "x-ywsp-signature": signature },
        body,
      ),
    ).toBe(false);
  });
});
