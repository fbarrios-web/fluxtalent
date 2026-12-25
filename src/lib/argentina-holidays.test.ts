import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { argentinaNationalHolidays, parseOfficialHolidays } from "./argentina-holidays.ts";
import { loadArgentinaHolidays } from "./argentina-holidays.server.ts";

describe("feriados nacionales argentinos", () => {
  it("calcula los feriados móviles en distintos años", () => {
    const dates = argentinaNationalHolidays(2027);
    for (const day of ["01-01", "02-08", "02-09", "03-26", "06-21", "08-16", "10-11", "11-20", "12-25"]) {
      assert.equal(dates.has(`2027-${day}`), true, day);
    }
    assert.equal(dates.has("2027-03-25"), false); // Jueves Santo is not a national holiday.
  });
  it("lee las fechas oficiales sin agregar celebraciones personales ni otro año", () => {
    const items = [...argentinaNationalHolidays(2026)].map(startDate => ({ item: { startDate, additionalProperty: { value: "inamovible" } } }));
    items.push({ item: { startDate: "2026-03-23", additionalProperty: { value: "turistico" } } });
    items.push({ item: { startDate: "2026-09-11", additionalProperty: { value: "no_laborable" } } });
    items.push({ item: { startDate: "2027-01-01", additionalProperty: { value: "inamovible" } } });
    const dates = parseOfficialHolidays({ mainEntity: { itemListElement: items } }, 2026);
    assert.equal(dates.has("2026-03-23"), true);
    assert.equal(dates.has("2026-09-11"), false);
    assert.equal(dates.has("2027-01-01"), false);
    assert.throws(() => parseOfficialHolidays({ mainEntity: { itemListElement: [] } }, 2026));
  });
  it("ante una falla conserva el calendario verificado o frena el envío sin perder la programación", async () => {
    const original = globalThis.fetch;
    try {
      globalThis.fetch = async () => new Response("unavailable", { status: 503 });
      assert.equal((await loadArgentinaHolidays(2026)).has("2026-12-07"), true);
      await assert.rejects(() => loadArgentinaHolidays(2027));
      assert.equal((await loadArgentinaHolidays(2027, true)).has("2027-01-01"), true);
      globalThis.fetch = async () => new Response("not published", { status: 404 });
      assert.equal((await loadArgentinaHolidays(2027)).has("2027-02-08"), true);
    } finally { globalThis.fetch = original; }
  });
});