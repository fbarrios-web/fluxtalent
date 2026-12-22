import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readAllExportApplications, freddoExportDetails, exportQuestionLabels, vacancyExportRows } from "./vacancy-export.ts";

describe("exportación completa de vacantes", () => {
  it("exporta las 3.769 postulaciones sin perder respuestas después de las primeras 1.000", async () => {
    const source = Array.from({ length: 3769 }, (_, i) => ({ id: String(i), sensitive_answers: { dni: "44892421", birth_date: "2003-07-10" }, screening_answers: { "Pregunta filtro": `respuesta-${i}` } }));
    const apps = await readAllExportApplications(async (offset, size) => source.slice(offset, offset + size));
    const rows = vacancyExportRows(apps, ["Pregunta filtro"], true);
    assert.equal(rows.length, 3769);
    assert.deepEqual(rows[3768]?.slice(6), ["44892421", "10/07/2003", "", "", "", "", "respuesta-3768"]);
  });
  it("recupera zona y localidad de respuestas históricas sin inventar datos", () => {
    assert.deepEqual(freddoExportDetails({ id: "old", sensitive_answers: { dni: "44892421", birth_date: "2003-07-10" }, screening_answers: { "¿En que zona de AMBA vivís? ": "CABA", "¿En qué localidad de GBA o barrio de CABA vivís? (ej: Banfield en GBA, Boedo en CABA)": "Belgrano en CABA" } }), ["44892421", "10/07/2003", "CABA", "Belgrano en CABA"]);
    assert.deepEqual(freddoExportDetails({ id: "empty" }), ["", "", "", ""]);
  });
  it("prioriza los campos actuales y conserva preguntas filtro eliminadas", () => {
    const app = { id: "new", sensitive_answers: { cuil: "27-44892421-7", zona: "Zona Norte", localidad: "San Isidro" }, screening_answers: { "¿En que zona de AMBA vivís?": "CABA", "Pregunta anterior": ["Sí", "Otra"] } };
    assert.deepEqual(freddoExportDetails(app), ["27-44892421-7", "", "Zona Norte", "San Isidro"]);
    const questions = exportQuestionLabels([app], ["Pregunta actual"]);
    assert.deepEqual(questions, ["Pregunta actual", "¿En que zona de AMBA vivís?", "Pregunta anterior"]);
    assert.equal(vacancyExportRows([app], questions, true)[0]?.at(-1), "Sí, Otra");
  });
  it("no descarga una exportación parcial si falla una página", async () => {
    await assert.rejects(readAllExportApplications(async () => { throw new Error("read failed"); }), /read failed/);
  });
  it("incluye la categoría y la sucursal asignada en el Excel de Freddo", () => {
    const apps = [
      { id: "a", category: "B+", branch_id: "s1" },
      { id: "b", category: null, branch_id: null },
      { id: "c", category: "C", branch_id: "borrada" },
    ];
    const rows = vacancyExportRows(apps, [], true, { s1: "FREDDO NORDELTA" });
    assert.deepEqual(rows.map(r => r.slice(10)), [["B+", "FREDDO NORDELTA"], ["", ""], ["C", ""]]);
    assert.equal(vacancyExportRows(apps, [], false)[0]?.length, 9);
  });
});