import { classifyReconciliationRow } from "./reconciliation.service";

describe("classifyReconciliationRow", () => {
  const attempt = { amount: 1250n, currency: "YER", status: "succeeded" };
  it("matches an exact successful credit", () => {
    expect(
      classifyReconciliationRow({
        attempt,
        amount: 1250n,
        currency: "YER",
        direction: "credit",
        providerStatus: "succeeded",
      }),
    ).toBe("matched");
  });
  it("keeps unmatched provider references unmatched", () => {
    expect(
      classifyReconciliationRow({
        amount: 1250n,
        currency: "YER",
        direction: "credit",
        providerStatus: "succeeded",
      }),
    ).toBe("unmatched");
  });
  it("flags amount or currency differences", () => {
    expect(
      classifyReconciliationRow({
        attempt,
        amount: 1251n,
        currency: "YER",
        direction: "credit",
        providerStatus: "succeeded",
      }),
    ).toBe("amount_mismatch");
    expect(
      classifyReconciliationRow({
        attempt,
        amount: 1250n,
        currency: "SAR",
        direction: "credit",
        providerStatus: "succeeded",
      }),
    ).toBe("amount_mismatch");
  });
  it("flags debit, reversed, and conflicting statuses", () => {
    expect(
      classifyReconciliationRow({
        attempt,
        amount: 1250n,
        currency: "YER",
        direction: "debit",
        providerStatus: "succeeded",
      }),
    ).toBe("status_mismatch");
    expect(
      classifyReconciliationRow({
        attempt,
        amount: 1250n,
        currency: "YER",
        direction: "credit",
        providerStatus: "failed",
      }),
    ).toBe("status_mismatch");
    expect(
      classifyReconciliationRow({
        attempt,
        amount: 1250n,
        currency: "YER",
        direction: "credit",
        providerStatus: "reversed",
      }),
    ).toBe("status_mismatch");
  });
  it("does not treat an unknown attempt as a confirmed success", () => {
    expect(
      classifyReconciliationRow({
        attempt: { ...attempt, status: "unknown" },
        amount: 1250n,
        currency: "YER",
        direction: "credit",
        providerStatus: "succeeded",
      }),
    ).toBe("status_mismatch");
  });
});
