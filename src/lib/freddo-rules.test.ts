import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { dniFromIdentity, isValidCuil, rejectionDueAt } from "./freddo-rules.ts";

// Horas en UTC; Buenos Aires = UTC-3.
describe("mail No avanza: 72 hs y lunes a viernes 10-17", () => {
  it("lunes 11:00 → jueves 11:00", () => {
    assert.equal(rejectionDueAt(new Date("2026-12-07T14:00:00Z")).toISOString(), "2026-12-10T14:00:00.000Z");
  });
  it("martes 18:00 → viernes 18:00 queda fuera, pasa al lunes 10:00", () => {
    assert.equal(rejectionDueAt(new Date("2026-12-08T21:00:00Z")).toISOString(), "2026-12-14T13:00:00.000Z");
  });
  it("jueves 12:00 → domingo, pasa al lunes 10:00", () => {
    assert.equal(rejectionDueAt(new Date("2026-12-10T15:00:00Z")).toISOString(), "2026-12-14T13:00:00.000Z");
  });
  it("lunes 08:00 → jueves 08:00, pasa a jueves 10:00", () => {
    assert.equal(rejectionDueAt(new Date("2026-12-07T11:00:00Z")).toISOString(), "2026-12-10T13:00:00.000Z");
  });
});

describe("CUIL", () => {
  it("valida dígito verificador", () => {
    assert.equal(isValidCuil("20-12345678-6"), true);
    assert.equal(isValidCuil("20-12345678-5"), false);
    assert.equal(isValidCuil("12345678"), false);
  });
  it("el DNI dentro del CUIL coincide con el DNI cargado antes", () => {
    assert.equal(dniFromIdentity("20-12345678-6"), dniFromIdentity("12.345.678"));
  });
});
