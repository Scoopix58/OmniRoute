// Free VIN decoding through the NHTSA vPIC API (no key required).
// Coverage is best for cars sold in North America; for European and Russian-market VINs
// it often returns only the make and year, which is why the bot also decodes offline.

const NHTSA_URL = "https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues";

function clean(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text === "" || text === "Not Applicable" || text === "0" ? null : text;
}

/** Map one vPIC `Results[0]` row to the fields the bot uses. */
export function parseNhtsaResult(row) {
  if (!row) return null;
  const displacement = clean(row.DisplacementL);
  const liters = displacement ? Number.parseFloat(displacement) : NaN;
  return {
    make: clean(row.Make),
    model: clean(row.Model),
    year: clean(row.ModelYear) ? Number(row.ModelYear) : null,
    trim: clean(row.Trim),
    series: clean(row.Series),
    bodyClass: clean(row.BodyClass),
    driveType: clean(row.DriveType),
    fuelType: clean(row.FuelTypePrimary),
    engineLiters: Number.isFinite(liters) ? Math.round(liters * 10) / 10 : null,
    engineCylinders: clean(row.EngineCylinders) ? Number(row.EngineCylinders) : null,
    transmission: clean(row.TransmissionStyle),
    plantCountry: clean(row.PlantCountry),
    errorText: clean(row.ErrorText),
  };
}

export async function decodeVinNhtsa(vin, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const url = `${NHTSA_URL}/${encodeURIComponent(vin)}?format=json`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`NHTSA ответила ${res.status}`);
  const body = await res.json();
  return parseNhtsaResult(body?.Results?.[0]);
}
