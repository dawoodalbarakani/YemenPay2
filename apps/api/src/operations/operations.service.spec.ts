import { BadRequestException } from "@nestjs/common";
import { OperationsService } from "./operations.service";

describe("OperationsService safety boundaries", () => {
  const service = new OperationsService({} as never);

  it("rejects out-of-range operational queue limits", async () => {
    await expect(service.listUnresolvedPayments(0)).rejects.toThrow(
      BadRequestException,
    );
    expect(() => service.listDeadLetters(101)).toThrow(BadRequestException);
  });

  it("requires an evidence reference before accepting a reconciliation match", async () => {
    await expect(
      service.reviewReconciliationItem("operator-id", "item-id", {
        decision: "accept_match",
        rationale: "Provider evidence reviewed and confirms this match.",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("rejects whitespace-only case notes before opening a database transaction", async () => {
    await expect(
      service.addPaymentCaseNote("operator-id", "attempt-id", {
        note: "                         ",
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
