import { createHmac } from "node:crypto";
import { GenericHttpProviderAdapter } from "./generic-http-provider.adapter";

describe("GenericHttpProviderAdapter", () => {
  const adapter = new GenericHttpProviderAdapter({
    code: "mock_wallet",
    baseUrl: "http://127.0.0.1:4100",
    createPath: "/payments",
    queryPath: "/payments/{reference}",
    apiKey: "test-only-provider-token",
    webhookSecret: "test-only-webhook-secret",
    interactionMode: "both",
  });

  it("verifies the exact raw webhook body with HMAC-SHA256", async () => {
    const body = Buffer.from(
      JSON.stringify({
        event_id: "evt_1",
        type: "payment.updated",
        status: "succeeded",
      }),
    );
    const signature = createHmac("sha256", "test-only-webhook-secret")
      .update(body)
      .digest("hex");
    await expect(
      adapter.verifyWebhook(
        { "x-provider-signature": "sha256=" + signature },
        body,
      ),
    ).resolves.toBe(true);
    await expect(
      adapter.verifyWebhook(
        { "x-provider-signature": "sha256=" + signature },
        Buffer.from(body.toString() + " "),
      ),
    ).resolves.toBe(false);
  });

  it("normalizes provider webhook identifiers and payment states", async () => {
    const body = Buffer.from(
      JSON.stringify({
        event_id: "evt_2",
        type: "payment.completed",
        attempt_id: "attempt-1",
        provider_reference: "ref-1",
        status: "paid",
      }),
    );
    const event = await adapter.parseWebhook({}, body);
    expect(event).toMatchObject({
      eventId: "evt_2",
      eventType: "payment.completed",
      attemptId: "attempt-1",
      providerReference: "ref-1",
      status: "succeeded",
    });
  });

  it("rejects an adapter without a webhook secret", async () => {
    const noWebhookSecret = new GenericHttpProviderAdapter({
      code: "no_hook",
      baseUrl: "http://127.0.0.1:4100",
      createPath: "/payments",
      apiKey: "test",
      interactionMode: "direct_api",
    });
    await expect(
      noWebhookSecret.verifyWebhook(
        { "x-provider-signature": "abc" },
        Buffer.from("{}"),
      ),
    ).resolves.toBe(false);
  });
  it("rejects provider endpoints that can redirect requests to another origin", () => {
    expect(
      () =>
        new GenericHttpProviderAdapter({
          code: "unsafe_wallet",
          baseUrl: "https://wallet.example",
          createPath: "https://attacker.example/collect",
          apiKey: "test",
          interactionMode: "direct_api",
        }),
    ).toThrow(/relative path/);
    expect(
      () =>
        new GenericHttpProviderAdapter({
          code: "unsafe_wallet",
          baseUrl: "https://wallet.example",
          createPath: "//attacker.example/collect",
          apiKey: "test",
          interactionMode: "direct_api",
        }),
    ).toThrow(/relative path/);
  });

  it("rejects non-loopback HTTP provider endpoints even outside production", () => {
    expect(
      () =>
        new GenericHttpProviderAdapter({
          code: "unsafe_wallet",
          baseUrl: "http://wallet.example",
          createPath: "/payments",
          apiKey: "test",
          interactionMode: "direct_api",
        }),
    ).toThrow(/HTTPS/);
  });

  it("rejects unsafe provider configuration values", () => {
    expect(
      () =>
        new GenericHttpProviderAdapter({
          code: "Bad Provider",
          baseUrl: "https://wallet.example",
          createPath: "/payments",
          apiKey: "test",
          interactionMode: "direct_api",
        }),
    ).toThrow(/stable lowercase identifier/);
    expect(
      () =>
        new GenericHttpProviderAdapter({
          code: "wallet",
          baseUrl: "https://user:password@wallet.example",
          createPath: "/payments",
          apiKey: "test",
          interactionMode: "direct_api",
        }),
    ).toThrow(/credentials/);
    expect(
      () =>
        new GenericHttpProviderAdapter({
          code: "wallet",
          baseUrl: "https://wallet.example",
          createPath: "/payments",
          apiKey: "test",
          interactionMode: "direct_api",
          timeoutMs: 61_000,
        }),
    ).toThrow(/timeout/);
  });

  it("rejects malformed webhook signatures before timing-safe comparison", async () => {
    await expect(
      adapter.verifyWebhook(
        { "x-provider-signature": "sha256=not-a-hex-digest" },
        Buffer.from("{}"),
      ),
    ).resolves.toBe(false);
  });
  it("sends the stable attempt idempotency key and rejects redirects", async () => {
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "pending",
            provider_reference: "provider-ref-1",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(new Response("", { status: 302 }));
    try {
      await expect(
        adapter.createPayment({
          paymentIntentId: "intent-1",
          merchantId: "merchant-1",
          amountMinor: "1500",
          currency: "YER",
          idempotencyKey: "attempt-stable-id",
        }),
      ).resolves.toMatchObject({
        status: "pending",
        providerReference: "provider-ref-1",
      });
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toBe("http://127.0.0.1:4100/payments");
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).get("idempotency-key")).toBe(
        "attempt-stable-id",
      );
      await expect(
        adapter.createPayment({
          paymentIntentId: "intent-2",
          merchantId: "merchant-1",
          amountMinor: "1500",
          currency: "YER",
          idempotencyKey: "attempt-stable-id-2",
        }),
      ).rejects.toThrow(/HTTP 302/);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("URL-encodes provider references in query paths", async () => {
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "succeeded", provider_reference: "ref/1" }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    try {
      await expect(adapter.queryPayment!("ref/1?x=1")).resolves.toMatchObject({
        status: "succeeded",
      });
      expect(String(fetchMock.mock.calls[0][0])).toBe(
        "http://127.0.0.1:4100/payments/ref%2F1%3Fx%3D1",
      );
    } finally {
      fetchMock.mockRestore();
    }
  });
});
