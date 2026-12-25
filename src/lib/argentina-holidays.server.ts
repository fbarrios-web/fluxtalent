import { argentinaNationalHolidays, parseOfficialHolidays } from "./argentina-holidays";

// Verified against https://www.argentina.gob.ar/sites/default/files/holidays-2026-es.json.
// A small fallback, not an indefinitely growing calendar archive.
const VERIFIED_2026 = ["01-01", "02-16", "02-17", "03-23", "03-24", "04-02", "04-03", "05-01", "05-25", "06-15", "06-20", "07-09", "07-10", "08-17", "10-12", "11-09", "11-23", "12-07", "12-08", "12-25"];

/** No applicant data leaves the app; only the requested calendar year is sent. */
export async function loadArgentinaHolidays(year: number, forScheduling = false): Promise<ReadonlySet<string>> {
  try {
    const response = await fetch(`https://www.argentina.gob.ar/sites/default/files/holidays-${year}-es.json`, {
      signal: AbortSignal.timeout(5000),
    });
    // The official next-year calendar may not have been published yet.
    if (response.status === 404 && year > 2026) return argentinaNationalHolidays(year);
    if (!response.ok) throw new Error(`Calendario nacional ${year}: HTTP ${response.status}`);
    return parseOfficialHolidays(await response.json(), year);
  } catch (error) {
    if (year === 2026) return new Set(VERIFIED_2026.map(date => `2026-${date}`));
    // Scheduling may use a provisional due date; delivery always checks again.
    if (forScheduling) return argentinaNationalHolidays(year);
    // An outage or malformed calendar must not cause a holiday delivery.
    throw error;
  }
}