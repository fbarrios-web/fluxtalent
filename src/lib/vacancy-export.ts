export type ExportApplication = {
  id: string;
  first_name?: unknown; last_name?: unknown; email?: unknown; phone?: unknown;
  cv_url?: unknown; stage?: unknown; match_score?: unknown; linkedin?: unknown;
  created_at?: unknown; source?: unknown; sensitive_answers?: unknown; screening_answers?: unknown;
  category?: unknown; branch_id?: unknown;
};

export async function readAllExportApplications<T>(loadPage: (offset: number, size: number) => Promise<T[]>): Promise<T[]> {
  const result: T[] = [];
  const size = 500;
  for (let offset = 0; ; offset += size) {
    const page = await loadPage(offset, size);
    result.push(...page);
    if (page.length < size) return result;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function format(value: unknown): string {
  return value == null ? "" : Array.isArray(value) ? value.join(", ") : typeof value === "object" ? JSON.stringify(value) : String(value);
}
function label(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function exportQuestionLabels(applications: ExportApplication[], currentQuestions: string[]): string[] {
  const labels = new Set(currentQuestions);
  for (const app of applications) for (const key of Object.keys(record(app.screening_answers))) labels.add(key);
  return [...labels];
}

export function freddoExportDetails(app: ExportApplication): string[] {
  const sensitive = record(app.sensitive_answers);
  const answers = record(app.screening_answers);
  const read = (keys: string[], historical: (question: string) => boolean) => {
    for (const key of keys) if (format(sensitive[key]).trim()) return format(sensitive[key]);
    for (const [question, answer] of Object.entries(answers)) {
      if (historical(label(question)) && format(answer).trim()) return format(answer);
    }
    return "";
  };
  const identity = read(["cuil", "dni"], q => /\bcuil\b|\bdni\b/.test(q));
  const birth = read(["birth_date"], q => q.includes("fecha de nacimiento"));
  // Reuse only answers actually supplied in the old form; never infer missing data.
  const zone = read(["zona"], q => q === "zona" || /en que zona.*vivis/.test(q));
  const locality = read(["localidad"], q => q === "localidad" || /en que localidad.*vivis/.test(q));
  return [identity, /^\d{4}-\d{2}-\d{2}$/.test(birth) ? birth.split("-").reverse().join("/") : birth, zone, locality];
}

export const FREDDO_EXPORT_HEADERS = ["CUIL", "Fecha de nacimiento", "Zona", "Localidad", "Categoría", "Sucursal asignada"] as const;

export function vacancyExportRows(applications: ExportApplication[], questions: string[], isFreddo: boolean, branchNames: Record<string, string> = {}): unknown[][] {
  return applications.map(app => {
    const answers = record(app.screening_answers);
    return [
      `${format(app.first_name)} ${format(app.last_name)}`.trim(),
      app.email ?? "", app.phone ?? "", app.cv_url ?? "", app.stage ?? "",
      app.match_score != null ? `${format(app.match_score)}%` : "",
      ...(isFreddo ? [...freddoExportDetails(app), format(app.category), typeof app.branch_id === "string" ? branchNames[app.branch_id] ?? "" : ""] : [app.linkedin ?? "", app.created_at ? new Date(String(app.created_at)).toLocaleString("es-AR") : "", app.source ?? ""]),
      ...questions.map(question => format(answers[question])),
    ];
  });
}