import test from "node:test";
import assert from "node:assert/strict";
import { validateWebhookEndpointInput } from "./webhook-endpoint.logic";

test("validateWebhookEndpointInput accepts public HTTPS port-443 endpoints", () => {
  const res = validateWebhookEndpointInput({
    url: "https://hooks.sanaafresh.example/yemenpay",
    eventTypes: ["payment.succeeded", "payment.failed"],
    status: "active",
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.hostname, "hooks.sanaafresh.example");
    assert.deepEqual(res.value.eventTypes, [
      "payment.succeeded",
      "payment.failed",
    ]);
  }
});

test("validateWebhookEndpointInput rejects private IPs, localhost, and non-HTTPS", () => {
  assert.equal(
    validateWebhookEndpointInput({
      url: "http://hooks.example.com/hook",
      eventTypes: ["payment.succeeded"],
    }).ok,
    false,
  );
  assert.equal(
    validateWebhookEndpointInput({
      url: "https://127.0.0.1/hook",
      eventTypes: ["payment.succeeded"],
    }).ok,
    false,
  );
  assert.equal(
    validateWebhookEndpointInput({
      url: "https://localhost:8443/hook",
      eventTypes: ["payment.succeeded"],
    }).ok,
    false,
  );
  assert.equal(
    validateWebhookEndpointInput({
      url: "https://hooks.example.com/hook",
      eventTypes: [],
    }).ok,
    false,
  );
});
