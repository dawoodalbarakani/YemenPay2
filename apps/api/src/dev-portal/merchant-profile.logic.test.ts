import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateDailyLimitUtilization,
  validateAdminLimitUpdate,
  validateAdminMerchantUpdate,
  validateMerchantProfileUpdate,
} from "./merchant-profile.logic";

test("validateMerchantProfileUpdate accepts public HTTPS websites and normalizes email", () => {
  const res = validateMerchantProfileUpdate({
    supportEmail: "  Billing@SanaaFresh.YE ",
    supportPhone: "+967 1 204 880",
    websiteUrl: "https://sanaafresh.example/store",
    defaultCurrency: "yer",
    receiptFooter: "Thank you for shopping at Sanaa Fresh Market",
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.supportEmail, "billing@sanaafresh.ye");
    assert.equal(res.value.defaultCurrency, "YER");
    assert.equal(res.value.websiteUrl, "https://sanaafresh.example/store");
  }
});

test("validateMerchantProfileUpdate rejects non-HTTPS or private hosts", () => {
  const badProto = validateMerchantProfileUpdate({
    supportEmail: "ops@example.com",
    supportPhone: "+967770000000",
    websiteUrl: "http://merchant.example",
    defaultCurrency: "YER",
  });
  assert.equal(badProto.ok, false);

  const loopback = validateMerchantProfileUpdate({
    supportEmail: "ops@example.com",
    supportPhone: "+967770000000",
    websiteUrl: "https://localhost:3000/hooks",
    defaultCurrency: "YER",
  });
  assert.equal(loopback.ok, false);
});

test("evaluateDailyLimitUtilization computes exact remaining capacity in integer minor units", () => {
  const res = evaluateDailyLimitUtilization({
    todayVolumeMinor: 2_500_000,
    dailyLimitMinor: 10_000_000,
  });
  assert.deepEqual(res, {
    todayVolumeMinor: 2_500_000,
    dailyLimitMinor: 10_000_000,
    remainingMinor: 7_500_000,
    percentUsed: 25,
    exceeded: false,
  });
});

test("validateAdminLimitUpdate blocks float limits and short audit reasons", () => {
  const badFloat = validateAdminLimitUpdate({
    kycTier: "sandbox_tier_2",
    dailyLimitMinor: 100500.5,
    reason: "Approved tier upgrade after KYB verification",
  });
  assert.equal(badFloat.ok, false);

  const ok = validateAdminLimitUpdate({
    kycTier: "sandbox_tier_2",
    dailyLimitMinor: 25_000_000,
    reason: "Approved tier upgrade after KYB verification",
  });
  assert.equal(ok.ok, true);
});

test("validateAdminMerchantUpdate validates combined merchant metadata, tier, and audit reason", () => {
  const bad = validateAdminMerchantUpdate({
    name: "AB",
    city: "Sanaa",
    businessType: "retail",
    status: "active",
    kycTier: "sandbox_tier_2",
    dailyLimitMinor: 25_000_000,
    reason: "Updated full merchant record",
  });
  assert.equal(bad.ok, false);

  const ok = validateAdminMerchantUpdate({
    name: "Sanaa Fresh Market",
    city: "Sanaa",
    businessType: "retail",
    status: "active",
    kycTier: "sandbox_enterprise",
    dailyLimitMinor: 100_000_000,
    reason: "Approved enterprise KYC review in Super Admin",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.kycTier, "sandbox_enterprise");
    assert.equal(ok.value.dailyLimitMinor, 100_000_000);
  }
});
