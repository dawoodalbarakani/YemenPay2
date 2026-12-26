import { createHmac, timingSafeEqual } from "node:crypto";

export interface SignatureVerificationInput {
  secret: string;
  timestampSec: number | string;
  rawBody: string;
  signatureHeader: string | undefined;
  nowSec?: number;
  maxSkewSec?: number;
}

export type SignatureRejectionReason =
  | "missing_signature"
  | "malformed_timestamp"
  | "stale_timestamp"
  | "malformed_signature"
  | "invalid_signature";

export type SignatureVerificationResult =
  | { ok: true; timestampSec: number }
  | { ok: false; reason: SignatureRejectionReason };

export function computeTimestampedHmacHex(
  secret: string,
  timestampSec: number,
  rawBody: string,
): string {
  return createHmac("sha256", secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest("hex");
}

export function verifyTimestampedHmacSignature(
  input: SignatureVerificationInput,
): SignatureVerificationResult {
  const maxSkewSec = input.maxSkewSec ?? 300;
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const parsedTs =
    typeof input.timestampSec === "number"
      ? input.timestampSec
      : Number.parseInt(String(input.timestampSec ?? "").trim(), 10);

  if (!Number.isSafeInteger(parsedTs) || parsedTs <= 0) {
    return { ok: false, reason: "malformed_timestamp" };
  }

  if (Math.abs(nowSec - parsedTs) > maxSkewSec) {
    return { ok: false, reason: "stale_timestamp" };
  }

  const rawHeader = (input.signatureHeader ?? "").trim();
  if (!rawHeader) {
    return { ok: false, reason: "missing_signature" };
  }

  const hexDigest = rawHeader.startsWith("sha256=")
    ? rawHeader.slice("sha256=".length)
    : rawHeader;

  if (!/^[a-f0-9]{64}$/i.test(hexDigest)) {
    return { ok: false, reason: "malformed_signature" };
  }

  const expectedHex = computeTimestampedHmacHex(
    input.secret,
    parsedTs,
    input.rawBody,
  );
  const providedBuf = Buffer.from(hexDigest.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { ok: false, reason: "invalid_signature" };
  }

  return { ok: true, timestampSec: parsedTs };
}

export interface CallbackTransitionInput {
  currentAttemptStatus: string;
  targetStatus: "succeeded" | "failed";
  alreadyAcceptedEvent: boolean;
}

export type CallbackTransitionOutcome =
  | { action: "dedupe" }
  | { action: "apply"; nextStatus: "succeeded" | "failed" }
  | { action: "ignore_terminal"; reason: string };

export function evaluateCallbackTransition(
  input: CallbackTransitionInput,
): CallbackTransitionOutcome {
  if (input.alreadyAcceptedEvent) {
    return { action: "dedupe" };
  }
  const current = input.currentAttemptStatus.trim();
  if (current === "succeeded" || current === "failed") {
    return {
      action: "ignore_terminal",
      reason: `Attempt is already terminal (${current})`,
    };
  }
  return { action: "apply", nextStatus: input.targetStatus };
}

export interface OpsHealthCounts {
  deadLetterOutbox: number;
  staleOutbox: number;
  unknownAttempts: number;
  unknownRefunds: number;
  openDisputes: number;
  rejectedCallbacks: number;
}

export interface OpsHealthSummary {
  status: "healthy" | "attention_required";
  exitCodeEquivalent: 0 | 2;
  blockers: string[];
}

export function evaluateOpsHealthStatus(
  counts: OpsHealthCounts,
): OpsHealthSummary {
  const blockers: string[] = [];
  if (counts.deadLetterOutbox > 0) {
    blockers.push(`${counts.deadLetterOutbox} dead-letter outbox event(s)`);
  }
  if (counts.staleOutbox > 0) {
    blockers.push(`${counts.staleOutbox} stale outbox lock(s)`);
  }
  if (counts.unknownAttempts > 0) {
    blockers.push(`${counts.unknownAttempts} unresolved unknown attempt(s)`);
  }
  if (counts.unknownRefunds > 0) {
    blockers.push(`${counts.unknownRefunds} unknown refund hold(s)`);
  }

  if (blockers.length > 0) {
    return {
      status: "attention_required",
      exitCodeEquivalent: 2,
      blockers,
    };
  }

  return {
    status: "healthy",
    exitCodeEquivalent: 0,
    blockers: [],
  };
}
