import { dniFromIdentity } from "./freddo-rules";

export const DUPLICATE_APPLICATION_MESSAGE = "Ya te postulaste a esta vacante. Solo se permite una postulación por persona.";

export function identityFieldIds(fields: unknown): Set<string> {
  const ids = new Set(["dni", "cuil", "cuit"]);
  if (!Array.isArray(fields)) return ids;
  for (const field of fields) {
    if (field && typeof field === "object" &&
      (/\bdni\b|\bcuil\b|\bcuit\b|documento/i.test(String(field.label ?? "")) || field.type === "cuil")) {
      ids.add(String(field.id));
    }
  }
  return ids;
}

export function extractApplicationIdentity(sensitive: unknown, screening: unknown, ids = identityFieldIds(null)): string {
  const sens = sensitive && typeof sensitive === "object" ? sensitive as Record<string, unknown> : {};
  for (const id of ids) {
    const identity = dniFromIdentity(sens[id]);
    if (identity.length >= 6) return identity;
  }
  const answers = screening && typeof screening === "object" ? screening as Record<string, unknown> : {};
  for (const [label, value] of Object.entries(answers)) {
    if (!/\bdni\b|\bcuil\b|\bcuit\b|documento/i.test(label)) continue;
    const identity = dniFromIdentity(Array.isArray(value) ? value[0] : value);
    if (identity.length >= 6) return identity;
  }
  return "";
}

type IdentityRow = { sensitive_answers: unknown; screening_answers: unknown };

export async function hasApplicationIdentity(
  identity: string,
  ids: Set<string>,
  loadPage: (offset: number, pageSize: number) => Promise<IdentityRow[]>,
): Promise<boolean> {
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const rows = await loadPage(offset, pageSize);
    if (rows.some(row => extractApplicationIdentity(row.sensitive_answers, row.screening_answers, ids) === identity)) return true;
    if (rows.length < pageSize) return false;
  }
}