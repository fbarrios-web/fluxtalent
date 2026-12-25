// Reglas exclusivas de Freddo: mail de "No avanza" diferido y CUIL.
// Horario de Buenos Aires = UTC-3 fijo (Argentina no usa horario de verano).
import { argentinaNationalHolidays } from "./argentina-holidays";
const BA_OFFSET_MS = 3 * 60 * 60 * 1000;
export const REJECTION_DELAY_HOURS = 72;
export const WINDOW_START_HOUR = 10;
export const WINDOW_END_HOUR = 17;

function toBa(d: Date) { return new Date(d.getTime() - BA_OFFSET_MS); }
function fromBa(d: Date) { return new Date(d.getTime() + BA_OFFSET_MS); }

/** Días hábiles de 10 a 17 hs, sin feriados nacionales (Buenos Aires). */
export function isInRejectionWindow(now: Date, holidays?: ReadonlySet<string>): boolean {
  const b = toBa(now);
  const day = b.getUTCDay();
  const h = b.getUTCHours();
  const excluded = holidays ?? argentinaNationalHolidays(b.getUTCFullYear());
  return day >= 1 && day <= 5 && h >= WINDOW_START_HOUR && h < WINDOW_END_HOUR
    && !excluded.has(b.toISOString().slice(0, 10));
}

/** 72 hs después de pasar a "No avanza", movido al próximo horario hábil si cae fuera. */
export function rejectionDueAt(movedAt: Date, holidays?: ReadonlySet<string>): Date {
  const base = new Date(movedAt.getTime() + REJECTION_DELAY_HOURS * 3600_000);
  if (isInRejectionWindow(base, holidays)) return base;
  const b = toBa(base);
  const next = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate(), WINDOW_START_HOUR));
  if (b.getUTCHours() >= WINDOW_START_HOUR) next.setUTCDate(next.getUTCDate() + 1);
  while (!isInRejectionWindow(fromBa(next), holidays)) next.setUTCDate(next.getUTCDate() + 1);
  return fromBa(next);
}

/** Organización con las adaptaciones de Freddo. */
export function isFreddoOrg(org: { name?: string | null; custom_features?: unknown } | null | undefined): boolean {
  const cf = (org?.custom_features ?? {}) as Record<string, unknown>;
  return cf["delayed_rejection_email"] === true || /freddo/i.test(String(org?.name ?? ""));
}

export function cuilDigits(v: unknown): string { return String(v ?? "").replace(/\D/g, ""); }

/** CUIL/CUIT válido: 11 dígitos con dígito verificador correcto. */
export function isValidCuil(v: unknown): boolean {
  const d = cuilDigits(v);
  if (!/^\d{11}$/.test(d)) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((s, wi, i) => s + wi * Number(d[i]), 0);
  let check = 11 - (sum % 11);
  if (check === 11) check = 0;
  if (check === 10) check = 9;
  return check === Number(d[10]);
}

/** DNI contenido en un CUIL (dígitos 3 a 10) o el DNI tal cual. */
export function dniFromIdentity(v: unknown): string {
  const d = cuilDigits(v);
  return d.length === 11 ? d.slice(2, 10).replace(/^0+/, "") : d.replace(/^0+/, "");
}

// ---- Categoría del candidato y columna "Stand by" ----
export const CANDIDATE_CATEGORIES = ["A", "A-", "B+", "B", "B-", "C"] as const;
export type CandidateCategory = typeof CANDIDATE_CATEGORIES[number];
export const STANDBY_LABEL = "Stand by";

/** Categoría C → "No avanza"; A, A-, B+, B y B- → "Stand by". */
export function stageForCategory(category: CandidateCategory): "standby" | "rejected" {
  return category === "C" ? "rejected" : "standby";
}

// ---- Modalidad de las entrevistas por vacante y etapa ----
export type InterviewSetup = { mode: "in_person" | "virtual"; format: "group" | "individual"; multiBranch: boolean };

/** Sin configuración explícita se mantiene el comportamiento anterior de la cuenta. */
export function interviewSetup(
  cfg: { mode?: unknown; format?: unknown; multi_branch?: unknown } | null | undefined,
  orgInPerson: boolean,
): InterviewSetup {
  const mode = cfg?.mode === "in_person" || cfg?.mode === "virtual" ? cfg.mode : orgInPerson ? "in_person" : "virtual";
  const format = cfg?.format === "group" || cfg?.format === "individual" ? cfg.format : orgInPerson ? "group" : "individual";
  return { mode, format, multiBranch: mode === "in_person" && cfg?.multi_branch === true };
}

/** Con multisucursal no se invita a nadie que no tenga sucursal asignada. */
export function missingBranch(setup: InterviewSetup, branchId: string | null | undefined): boolean {
  return setup.multiBranch && !branchId;
}
export const MISSING_BRANCH_MESSAGE = "Falta seleccionar sucursal";
