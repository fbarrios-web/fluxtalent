import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CANDIDATE_CATEGORIES, MISSING_BRANCH_MESSAGE, dniFromIdentity, interviewSetup, isInRejectionWindow, isValidCuil, missingBranch, rejectionDueAt, stageForCategory } from "./freddo-rules.ts";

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
  it("Navidad no envía y pasa al lunes siguiente a las 10", () => {
    assert.equal(isInRejectionWindow(new Date("2026-12-25T14:00:00Z")), false);
    assert.equal(rejectionDueAt(new Date("2026-12-22T14:00:00Z")).toISOString(), "2026-12-28T13:00:00.000Z");
  });
  it("cruza el año sin enviar en Año Nuevo", () => {
    assert.equal(rejectionDueAt(new Date("2026-12-29T14:00:00Z")).toISOString(), "2027-01-04T13:00:00.000Z");
  });
  it("excluye Carnaval y Viernes Santo", () => {
    for (const date of ["2027-02-08", "2027-02-09", "2027-03-26"]) {
      assert.equal(isInRejectionWindow(new Date(`${date}T14:00:00Z`)), false);
    }
    assert.equal(rejectionDueAt(new Date("2027-02-05T14:00:00Z")).toISOString(), "2027-02-10T13:00:00.000Z");
  });
  it("respeta feriados trasladados y la hora de Buenos Aires", () => {
    assert.equal(isInRejectionWindow(new Date("2026-06-15T14:00:00Z")), false);
    assert.equal(isInRejectionWindow(new Date("2026-06-17T14:00:00Z")), true);
    assert.equal(isInRejectionWindow(new Date("2026-12-28T12:59:00Z")), false);
    assert.equal(isInRejectionWindow(new Date("2026-12-28T13:00:00Z")), true);
    assert.equal(isInRejectionWindow(new Date("2026-12-28T20:00:00Z")), false);
  });
  it("el calendario oficial agrega días turísticos y protege pendientes anteriores", () => {
    const holidays = new Set(["2026-03-23", "2026-03-24"]);
    assert.equal(isInRejectionWindow(new Date("2026-03-23T14:00:00Z"), holidays), false);
    assert.equal(rejectionDueAt(new Date("2026-03-20T14:00:00Z"), holidays).toISOString(), "2026-03-25T13:00:00.000Z");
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

describe("categoría del candidato y Stand by", () => {
  it("A, A-, B+, B y B- van a Stand by; C va a No avanza", () => {
    for (const c of ["A", "A-", "B+", "B", "B-"] as const) assert.equal(stageForCategory(c), "standby");
    assert.equal(stageForCategory("C"), "rejected");
    assert.deepEqual([...CANDIDATE_CATEGORIES], ["A", "A-", "B+", "B", "B-", "C"]);
  });
});

describe("modalidad de entrevistas y multisucursal", () => {
  it("sin configuración se mantiene el comportamiento anterior de la cuenta", () => {
    assert.deepEqual(interviewSetup(null, true), { mode: "in_person", format: "group", multiBranch: false });
    assert.deepEqual(interviewSetup(null, false), { mode: "virtual", format: "individual", multiBranch: false });
  });
  it("permite presencial individual y virtual grupal", () => {
    assert.deepEqual(interviewSetup({ mode: "in_person", format: "individual" }, false), { mode: "in_person", format: "individual", multiBranch: false });
    assert.deepEqual(interviewSetup({ mode: "virtual", format: "group" }, true), { mode: "virtual", format: "group", multiBranch: false });
  });
  it("multisucursal solo aplica a entrevistas presenciales", () => {
    assert.equal(interviewSetup({ mode: "virtual", format: "group", multi_branch: true }, false).multiBranch, false);
    assert.equal(interviewSetup({ mode: "in_person", format: "group", multi_branch: true }, false).multiBranch, true);
  });
  it("con multisucursal, sin sucursal asignada no se invita", () => {
    const multi = interviewSetup({ mode: "in_person", format: "group", multi_branch: true }, false);
    assert.equal(missingBranch(multi, null), true);
    assert.equal(missingBranch(multi, "b1"), false);
    assert.equal(missingBranch(interviewSetup(null, true), null), false);
    assert.equal(MISSING_BRANCH_MESSAGE, "Falta seleccionar sucursal");
  });
});
