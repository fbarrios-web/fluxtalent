import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyApprovedPayment, reconcileDueMercadoPagoRenewals, syncOrgMercadoPagoPayments } from "./billing-renew.server";
import { isAlphanumericId, isNumericId, resolvePublicOrigin } from "./mercadopago.server";
import { getCurrentCycle, getOrgPlan, getCvsThisCycle, getNewVacanciesThisCycle } from "./plan-limits";
import { canWriteOrg } from "./entitlement";

const org = {
  subscription_status: "active", plan_price_ars: 48000, cv_limit_override: 1000,
  usage_cycle_start: "2026-10-22T13:11:00.000Z", current_period_end: "2026-11-21T13:11:00.000Z",
};
function client(filters: Array<[string, string]> = []) {
  const query = {
    select: () => query, eq: () => query, not: () => query,
    gte: (_: string, v: string) => { filters.push(["gte", v]); return query; },
    lt: (_: string, v: string) => { filters.push(["lt", v]); return query; },
    maybeSingle: async () => ({ data: org }),
    then: (resolve: (value: { count: number }) => unknown) => resolve({ count: 0 }),
  };
  return { from: () => query };
}
describe("paid renewal quotas", () => {
  it("Bridge keeps its agreed 1,000 CVs and Pro's 10 vacancies", async () => {
    const plan = await getOrgPlan(client(), "bridge");
    assert.equal(plan.maxCvsPerMonth, 1000);
    assert.equal(plan.maxVacancies, 10);
    assert.equal(plan.maxNewVacanciesPerCycle, 10);
  });
  it("renewal restores write access", () => {
    assert.equal(canWriteOrg(org, Date.parse("2026-10-22T14:00:00Z")), true);
    assert.equal(canWriteOrg({ ...org, current_period_end: "2026-10-21T20:58:07Z" }, Date.parse("2026-10-22T14:00:00Z")), false);
  });
  it("CVs and new vacancies count only the renewed cycle", async () => {
    const filters: Array<[string, string]> = [];
    const cycle = await getCurrentCycle(client(), "bridge");
    assert.equal(cycle.start.toISOString(), org.usage_cycle_start);
    assert.equal(await getCvsThisCycle(client(filters), "bridge"), 0);
    assert.equal(await getNewVacanciesThisCycle(client(filters), "bridge"), 0);
    assert.deepEqual(filters, [["gte", org.usage_cycle_start], ["lt", org.current_period_end], ["gte", org.usage_cycle_start], ["lt", org.current_period_end]]);
  });
  it("approval delegates to the atomic payment operation and preserves retry results", async () => {
    let called = false;
    const sb = { rpc: async (name: string, input: Record<string, unknown>) => {
      called = true;
      assert.equal(name, "apply_verified_payment");
      assert.equal(input._payment_id, "renewal-123");
      assert.equal(input._org_id, "bridge");
      return { data: { periodEnd: org.current_period_end, duplicate: true }, error: null };
    } };
    const result = await applyApprovedPayment(sb, { orgId: "bridge", providerPaymentId: "renewal-123", amountArs: 48000 });
    assert.equal(called, true);
    assert.equal(result.duplicate, true);
    assert.equal(result.periodEnd, org.current_period_end);
  });
  it("failed activation is thrown so the provider retries", async () => {
    await assert.rejects(applyApprovedPayment({ rpc: async () => ({ error: new Error("write failed") }) }, {
      orgId: "bridge", providerPaymentId: "renewal-123", amountArs: 48000,
    }), /write failed/);
  });
  it("Mercado Pago ID validators and public origin allowlist reject unsafe values", () => {
    assert.equal(isNumericId("190938823906"), true);
    assert.equal(isNumericId("190938823906/../other"), false);
    assert.equal(isAlphanumericId("33b02a9929b447d0af332bf92180d3bb"), true);
    assert.equal(isAlphanumericId("bad/id"), false);
    assert.equal(resolvePublicOrigin("https://fluxtalent.com.ar"), "https://fluxtalent.com.ar");
    assert.equal(resolvePublicOrigin("http://localhost:8080"), "https://fluxtalent.com.ar");
    assert.equal(resolvePublicOrigin("https://id-preview--abc.lovable.app"), "https://fluxtalent.com.ar");
  });
  it("syncOrgMercadoPagoPayments applies approved recurring payments for linked preapproval", async () => {
    const applied: Array<Record<string, unknown>> = [];
    const sb = {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "bridge-id", mp_preapproval_id: "33b02a9929b447d0af332bf92180d3bb", current_period_end: "2026-11-21T13:13:51Z" } }) }) }),
      }),
      rpc: async (_name: string, input: Record<string, unknown>) => {
        applied.push(input);
        return { data: { periodEnd: "2026-12-21T18:29:29Z", previousStatus: "active", duplicate: false }, error: null };
      },
    };
    const mpRequest = async (path: string) => {
      if (path.startsWith("preapproval/search")) return { results: [] };
      if (path === "preapproval/33b02a9929b447d0af332bf92180d3bb") {
        return { id: "33b02a9929b447d0af332bf92180d3bb", next_payment_date: "2026-12-21T14:29:29-04:00", auto_recurring: { transaction_amount: 48000 } };
      }
      if (path.startsWith("authorized_payments/search")) {
        return {
          results: [
            { id: 7034194954, status: "processed", transaction_amount: 48000, date_created: "2026-11-21T15:18:05-04:00", payment: { id: 190938823906, status: "approved", status_detail: "accredited" } },
            { id: 7034194955, status: "rejected", transaction_amount: 48000, payment: { id: 190938823907, status: "rejected" } },
          ],
        };
      }
      return { results: [] };
    };
    const result = await syncOrgMercadoPagoPayments(sb, "bridge-id", { mpRequest });
    assert.equal(result.appliedCount, 1);
    assert.equal(result.periodEnd, "2026-12-21T18:29:29Z");
    assert.equal(applied.length, 1);
    assert.equal(applied[0]?._payment_id, "190938823906");
    assert.equal(applied[0]?._preapproval_id, "33b02a9929b447d0af332bf92180d3bb");
  });
  it("due renewals are reconciled without a provider notification, and old payments do not count as renewals", async () => {
    const calls: string[] = [];
    const sb = {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "bridge-id", mp_preapproval_id: "pro-sub", current_period_end: "2026-12-21T18:29:29Z" } }) }) }),
      }),
      rpc: async (name: string, input: Record<string, unknown>) => {
        calls.push(name);
        if (name === "claim_mp_renewal_checks") return { data: [{ org_id: "bridge-id" }], error: null };
        // The database reports a payment older than the last applied one as historical.
        const historical = input._payment_id === "176942547682";
        return { data: { periodEnd: "2027-01-21T18:29:29Z", previousStatus: "active", duplicate: historical, historical }, error: null };
      },
    };
    const mpRequest = async (path: string) => {
      if (path.startsWith("preapproval/search")) return { results: [] };
      if (path === "preapproval/pro-sub") return { id: "pro-sub", next_payment_date: "2027-01-21T18:29:29Z", auto_recurring: { transaction_amount: 48000 } };
      if (path.startsWith("authorized_payments/search")) {
        return { results: [
          { id: 2, transaction_amount: 48000, date_created: "2026-12-21T19:16:35Z", payment: { id: 195541452241, status: "approved" } },
          { id: 1, transaction_amount: 24000, date_created: "2026-09-02T22:05:46Z", payment: { id: 176942547682, status: "approved" } },
        ] };
      }
      return { results: [] };
    };
    const result = await reconcileDueMercadoPagoRenewals(sb, { mpRequest });
    assert.deepEqual(result, { checked: 1, applied: 1 });
    assert.equal(calls[0], "claim_mp_renewal_checks");
  });
});