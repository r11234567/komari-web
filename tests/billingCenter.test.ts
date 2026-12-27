import assert from "node:assert/strict";
import test from "node:test";
import {
  beijingBillingMonth,
  billingMonthKeys,
  billingPeriodRange,
  billingQuery,
  billingRequest,
  getBillingSnapshot,
  requestBillingCached,
  resetBillingCache,
} from "../src/utils/billing.ts";

test("monthly bills default to the Beijing month and allow all months in a year", () => {
  assert.equal(beijingBillingMonth(new Date("2026-12-31T15:59:59Z")), "2026-12");
  assert.equal(beijingBillingMonth(new Date("2026-12-31T16:00:00Z")), "2027-01");
  assert.deepEqual(billingMonthKeys("2027", "01"), ["2027-01"]);
  const allMonths = billingMonthKeys("2027", "");
  assert.equal(allMonths.length, 12);
  assert.equal(allMonths[11], "2027-12");
});

test("billing details preserve date bounds and period filters", () => {
  assert.deepEqual(billingPeriodRange("2028"), { from: "2028-01-01", to: "2028-12-31" });
  assert.deepEqual(billingPeriodRange("2027-02"), { from: "2027-02-01", to: "2027-02-28" });
  const query = billingQuery("/api/admin/billing/entries", {
    ...billingPeriodRange("2028-02"),
    clients: ["one", "two"],
    native_currencies: ["CNY", "USD"],
    types: ["base_accrual", "adjustment"],
    page: 2,
  });
  const params = new URL(query, "https://example.test").searchParams;
  assert.equal(params.get("to"), "2028-02-29");
  assert.equal(params.get("clients"), "one,two");
  assert.equal(params.get("native_currencies"), "CNY,USD");
  assert.equal(params.get("types"), "base_accrual,adjustment");
  assert.equal(params.get("page"), "2");
});

test("a read started before a fee or void refresh cannot repopulate the cache", async (t) => {
  resetBillingCache();
  t.after(resetBillingCache);
  const responses: Array<(value: Response) => void> = [];
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((resolve) => { responses.push(resolve); }));
  const url = "/api/admin/billing/overview?currency=USD";
  const older = requestBillingCached<number>(url);
  const joined = requestBillingCached<number>(url);
  resetBillingCache();
  const newer = requestBillingCached<number>(url);
  assert.equal(responses.length, 2);
  const result = (data: number) => Response.json({ status: "success", data });
  responses[1](result(2));
  assert.equal(await newer, 2);
  responses[0](result(1));
  assert.deepEqual(await Promise.all([older, joined]), [1, 1]);
  assert.equal(getBillingSnapshot(url), 2);
});

test("billingRequest rejects JSON null payloads cleanly without TypeError", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json(null));
  await assert.rejects(
    billingRequest("/api/admin/billing/overview"),
    (error: unknown) => error instanceof Error && !(error instanceof TypeError) && /Invalid response payload/.test(error.message),
  );
});

test("billingPeriodRange rejects malformed years and months", () => {
  for (const invalid of ["2026-13", "2026-00", "2026-1", "26", "bad", ""]) {
    assert.throws(() => billingPeriodRange(invalid), RangeError, `expected RangeError for ${invalid}`);
  }
  assert.deepEqual(billingPeriodRange("2026-09"), { from: "2026-09-01", to: "2026-09-30" });
});
