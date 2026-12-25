// Ley 27.399. UTC dates here represent calendar dates, not instants in Buenos Aires.
// Discretionary weekend transfers are supplied by the official annual calendar.
function dateKey(date: Date): string { return date.toISOString().slice(0, 10); }

export function argentinaNationalHolidays(year: number): ReadonlySet<string> {
  const dates = new Set<string>();
  const add = (month: number, day: number) => dates.add(dateKey(new Date(Date.UTC(year, month - 1, day))));
  for (const [month, day] of [[1, 1], [3, 24], [4, 2], [5, 1], [5, 25], [6, 20], [7, 9], [12, 8], [12, 25]] as const) add(month, day);
  // Gregorian Easter (Meeus): Carnaval is 48/47 days before; Good Friday 2 days before.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  const easter = new Date(Date.UTC(year, Math.floor(n / 31) - 1, n % 31 + 1));
  for (const offset of [-48, -47, -2]) {
    const date = new Date(easter);
    date.setUTCDate(date.getUTCDate() + offset);
    dates.add(dateKey(date));
  }
  for (const [month, day] of [[6, 17], [8, 17], [10, 12], [11, 20]] as const) {
    const date = new Date(Date.UTC(year, month - 1, day));
    const weekday = date.getUTCDay();
    if (weekday === 2 || weekday === 3) date.setUTCDate(date.getUTCDate() - weekday + 1);
    if (weekday === 4 || weekday === 5) date.setUTCDate(date.getUTCDate() + 8 - weekday);
    dates.add(dateKey(date));
  }
  return dates;
}

/** Only national, nationwide dates: excludes personal religious observances. */
export function parseOfficialHolidays(value: unknown, year: number): ReadonlySet<string> {
  const data = value as { mainEntity?: { itemListElement?: { item?: { startDate?: string; additionalProperty?: { value?: string } } }[] } };
  const items = data?.mainEntity?.itemListElement;
  if (!Array.isArray(items)) throw new Error("Calendario nacional inválido");
  const dates = new Set<string>();
  for (const entry of items) {
    const date = entry?.item?.startDate;
    const type = entry?.item?.additionalProperty?.value;
    if (typeof date === "string" && date.startsWith(`${year}-`) && /^\d{4}-\d{2}-\d{2}$/.test(date)
      && ["inamovible", "trasladable", "turistico"].includes(type ?? "")) dates.add(date);
  }
  if (dates.size < 12 || !dates.has(`${year}-01-01`) || !dates.has(`${year}-12-25`)) throw new Error("Calendario nacional incompleto");
  return dates;
}