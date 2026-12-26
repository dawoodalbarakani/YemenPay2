import test from "node:test";
import assert from "node:assert/strict";
import {
  computeTimestampedHmacHex,
  evaluateCallbackTransition,
  evaluateOpsHealthStatus,
  verifyTimestampedHmacSignature,
} from "./callback-security.logic";

const TEST_SECRET = "test-sandbox-signing-key";

test("verifyTimestampedHmacSignature accepts valid fresh signature", () => {
  const nowSec = 1_766_550_000;
  const rawBody = JSON.stringify({ eventId: "evt_01", status: "succeeded" });
  const hex = computeTimestampedHmacHex(TEST_SECRET, nowSec - 15, rawBody);

  const res = verifyTimestampedHmacSignature({
    secret: TEST_SECRET,
    timestampSec: nowSec - 15,
    rawBody,
    signatureHeader: `sha256=${hex}`,
    nowSec,
  });

  assert.deepEqual(res, { ok: true, timestampSec: nowSec - 15 });
});

test("verifyTimestampedHmacSignature rejects stale timestamp outside replay window", () => {
  const nowSec = 1_766_550_000;
  const staleTs = nowSec - 900;
  const rawBody = JSON.stringify({ eventId: "evt_02" });
  const hex = computeTimestampedHmacHex(TEST_SECRET, staleTs, rawBody);

  const res = verifyTimestampedHmacSignature({
    secret: TEST_SECRET,
    timestampSec: staleTs,
    rawBody,
    signatureHeader: `sha256=${hex}`,
    nowSec,
    maxSkewSec: 300,
  });

  assert.deepEqual(res, { ok: false, reason: "stale_timestamp" });
});

test("verifyTimestampedHmacSignature rejects forged and malformed signatures", () => {
  const nowSec = 1_766_550_000;
  const rawBody = JSON.stringify({ eventId: "evt_03" });

  const malformed = verifyTimestampedHmacSignature({
    secret: TEST_SECRET,
    timestampSec: nowSec,
    rawBody,
    signatureHeader: "sha256=not-valid-hex",
    nowSec,
  });
  assert.deepEqual(malformed, { ok: false, reason: "malformed_signature" });

  const forgedHex = "0".repeat(64);
  const forged = verifyTimestampedHmacSignature({
    secret: TEST_SECRET,
    timestampSec: nowSec,
    rawBody,
    signatureHeader: `sha256=${forgedHex}`,
    nowSec,
  });
  assert.deepEqual(forged, { ok: false, reason: "invalid_signature" });
});

test("evaluateCallbackTransition handles deduplication and terminal attempts", () => {
  assert.deepEqual(
    evaluateCallbackTransition({
      currentAttemptStatus: "unknown",
      targetStatus: "succeeded",
      alreadyAcceptedEvent: true,
    }),
    { action: "dedupe" },
  );

  assert.deepEqual(
    evaluateCallbackTransition({
      currentAttemptStatus: "succeeded",
      targetStatus: "failed",
      alreadyAcceptedEvent: false,
    }),
    {
      action: "ignore_terminal",
      reason: "Attempt is already terminal (succeeded)",
    },
  );

  assert.deepEqual(
    evaluateCallbackTransition({
      currentAttemptStatus: "unknown",
      targetStatus: "succeeded",
      alreadyAcceptedEvent: false,
    }),
    { action: "apply", nextStatus: "succeeded" },
  );
});

test("evaluateOpsHealthStatus mirrors ops:health exit codes", () => {
  assert.deepEqual(
    evaluateOpsHealthStatus({
      deadLetterOutbox: 0,
      staleOutbox: 0,
      unknownAttempts: 0,
      unknownRefunds: 0,
      openDisputes: 2,
      rejectedCallbacks: 1,
    }),
    { status: "healthy", exitCodeEquivalent: 0, blockers: [] },
  );

  const unhealthy = evaluateOpsHealthStatus({
    deadLetterOutbox: 1,
    staleOutbox: 0,
    unknownAttempts: 2,
    unknownRefunds: 1,
    openDisputes: 0,
    rejectedCallbacks: 0,
  });
  assert.equal(unhealthy.status, "attention_required");
  assert.equal(unhealthy.exitCodeEquivalent, 2);
  assert.equal(unhealthy.blockers.length, 3);
});
