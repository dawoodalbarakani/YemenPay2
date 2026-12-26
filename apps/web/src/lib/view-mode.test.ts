import test from "node:test";
import assert from "node:assert/strict";
import { filterItemsByQuery, normalizeViewMode } from "./view-mode";

test("normalizeViewMode defaults safely to list", () => {
  assert.equal(normalizeViewMode("grid"), "grid");
  assert.equal(normalizeViewMode("list"), "list");
  assert.equal(normalizeViewMode("unknown"), "list");
  assert.equal(normalizeViewMode(undefined), "list");
});

test("filterItemsByQuery filters by query and effective status cleanly", () => {
  const items = [
    {
      id: "1",
      title: "Fiber Plan",
      effectiveStatus: "active",
      code: "fiber-01",
    },
    {
      id: "2",
      title: "Clinic Deposit",
      effectiveStatus: "paused",
      code: "clinic-02",
    },
    {
      id: "3",
      title: "Coffee Box",
      effectiveStatus: "active",
      code: "coffee-03",
    },
  ];

  const activeOnly = filterItemsByQuery(items, "", "active", (i) => [
    i.title,
    i.code,
  ]);
  assert.deepEqual(
    activeOnly.map((i) => i.id),
    ["1", "3"],
  );

  const searchClinic = filterItemsByQuery(items, "CLINIC", "all", (i) => [
    i.title,
    i.code,
  ]);
  assert.deepEqual(
    searchClinic.map((i) => i.id),
    ["2"],
  );
});
