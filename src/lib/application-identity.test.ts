import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractApplicationIdentity, identityFieldIds, hasApplicationIdentity } from "./application-identity.ts";

describe("una postulación por DNI/CUIL y vacante", () => {
  it("detecta el mismo DNI en las cinco postulaciones aunque cambie el mail y estén en No avanza", () => {
    const prior = Array.from({ length: 5 }, (_, i) => ({ email: `monica${i}@example.com`, stage: "rejected", sensitive_answers: { dni: "44892421" } }));
    const incoming = extractApplicationIdentity({ cuil: "27-44892421-7" }, {});
    assert.equal(incoming, "44892421");
    assert.equal(prior.filter(row => extractApplicationIdentity(row.sensitive_answers, {}) === incoming).length, 5);
    assert.notEqual(extractApplicationIdentity({ dni: "44892422" }, {}), incoming);
  });
  it("normaliza DNI con puntos y ceros y el DNI contenido en CUIL", () => {
    assert.equal(extractApplicationIdentity({ dni: "044.892.421" }, {}), "44892421");
    assert.equal(extractApplicationIdentity({ cuil: "27-44892421-7" }, {}), "44892421");
  });
  it("incluye preguntas filtro y campos de identidad configurados", () => {
    assert.equal(extractApplicationIdentity({}, { "Número de documento": ["44.892.421"] }), "44892421");
    assert.equal(extractApplicationIdentity({ identity: "44892421" }, {}, identityFieldIds([{ id: "identity", label: "DNI" }])), "44892421");
    assert.equal(extractApplicationIdentity({ phone: "44892421" }, {}), "");
  });
  it("encuentra la identidad después de las primeras 1.000 postulaciones", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ sensitive_answers: { dni: String(30000000 + i) }, screening_answers: {} }));
    rows.push({ sensitive_answers: { dni: "44892421" }, screening_answers: {} });
    const offsets: number[] = [];
    assert.equal(await hasApplicationIdentity("44892421", identityFieldIds(null), async (offset, size) => {
      offsets.push(offset);
      return rows.slice(offset, offset + size);
    }), true);
    assert.deepEqual(offsets, [0, 500, 1000]);
    assert.equal(await hasApplicationIdentity("44892422", identityFieldIds(null), async (offset, size) => rows.slice(offset, offset + size)), false);
  });
  it("un error de lectura no permite continuar como si no hubiera duplicados", async () => {
    await assert.rejects(hasApplicationIdentity("44892421", identityFieldIds(null), async () => { throw new Error("read failed"); }), /read failed/);
  });
});