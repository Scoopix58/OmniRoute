// Offline VIN helpers: normalization, validation, check digit, WMI and model year.
// No network calls here, so this module works for any VIN even when NHTSA knows nothing
// about the car (common for European and Russian-market vehicles).

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

const TRANSLITERATION = {
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  E: 5,
  F: 6,
  G: 7,
  H: 8,
  J: 1,
  K: 2,
  L: 3,
  M: 4,
  N: 5,
  P: 7,
  R: 9,
  S: 2,
  T: 3,
  U: 4,
  V: 5,
  W: 6,
  X: 7,
  Y: 8,
  Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

// Position 10 model-year codes. The sequence repeats every 30 years
// (1980–2009, 2010–2039). Letters I, O, Q, U, Z and digit 0 are never used.
const YEAR_CODES = "ABCDEFGHJKLMNPRSTVWXY123456789";

// World Manufacturer Identifiers. Three-character entries win over two-character ones.
const WMI = {
  // Russia
  XTA: "Lada (АвтоВАЗ)",
  XTT: "УАЗ",
  XTH: "ГАЗ",
  X96: "ГАЗ",
  X9F: "Ford (Россия)",
  X7L: "Renault (Россия)",
  X7M: "Hyundai (ТагАЗ)",
  XW8: "Volkswagen (Россия)",
  XWE: "Kia (Автотор)",
  XWB: "Opel / Chevrolet (Россия)",
  XUF: "Chevrolet (Россия)",
  XUU: "Chevrolet / Daewoo (Автотор)",
  Z94: "Hyundai (Россия)",
  Z8N: "Nissan (Россия)",
  Z8T: "Peugeot / Citroën (Россия)",
  XMC: "Mitsubishi (Россия)",
  XW7: "Toyota (Россия)",
  Z6F: "Ford (Россия)",
  LVV: "Chery",
  LGW: "Haval (Great Wall)",
  LB3: "Geely",
  LGX: "BYD",
  LSG: "Chevrolet / Buick (SAIC-GM)",
  // Germany
  WVW: "Volkswagen",
  WV1: "Volkswagen (коммерческие)",
  WV2: "Volkswagen (автобусы)",
  WAU: "Audi",
  WBA: "BMW",
  WBS: "BMW M",
  WDB: "Mercedes-Benz",
  WDD: "Mercedes-Benz",
  W1K: "Mercedes-Benz",
  WP0: "Porsche",
  W0L: "Opel",
  WF0: "Ford (Германия)",
  // Other Europe
  VF1: "Renault",
  VF3: "Peugeot",
  VF7: "Citroën",
  TMB: "Škoda",
  VSS: "SEAT",
  ZFA: "Fiat",
  YV1: "Volvo",
  SAL: "Land Rover",
  SAJ: "Jaguar",
  UU1: "Dacia",
  // Asia
  JHM: "Honda",
  JN1: "Nissan",
  JT: "Toyota",
  JM: "Mazda",
  JF: "Subaru",
  JS: "Suzuki",
  JA: "Mitsubishi",
  KMH: "Hyundai",
  KNA: "Kia",
  KND: "Kia",
  // North America
  "1G": "General Motors",
  "1F": "Ford",
  "1C": "Chrysler / Jeep / Dodge",
  "1H": "Honda (США)",
  "2T": "Toyota (Канада)",
  "4T": "Toyota (США)",
  "5YJ": "Tesla",
};

const REGIONS = [
  [/^[A-H]/, "Африка"],
  [/^[J-R]/, "Азия"],
  [/^[S-Z]/, "Европа"],
  [/^[1-5]/, "Северная Америка"],
  [/^[6-7]/, "Океания"],
  [/^[8-9]/, "Южная Америка"],
];

/** Uppercase and drop spaces, dashes and other separators people paste in. */
export function normalizeVin(raw) {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[\s\-_.]/g, "");
}

/** Find the first VIN-shaped token in free text, or null. */
export function extractVin(text) {
  const match = String(text ?? "")
    .toUpperCase()
    .match(/(?<![A-Z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])/);
  return match ? match[0] : null;
}

export function isValidVinFormat(vin) {
  return VIN_RE.test(vin);
}

/** The check digit (position 9) that a VIN should carry, as "0".."9" or "X". */
export function computeCheckDigit(vin) {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const ch = vin[i];
    const value = /[0-9]/.test(ch) ? Number(ch) : TRANSLITERATION[ch];
    if (value === undefined) return null;
    sum += value * WEIGHTS[i];
  }
  const remainder = sum % 11;
  return remainder === 10 ? "X" : String(remainder);
}

export function lookupManufacturer(vin) {
  return WMI[vin.slice(0, 3)] ?? WMI[vin.slice(0, 2)] ?? null;
}

export function lookupRegion(vin) {
  for (const [re, name] of REGIONS) if (re.test(vin)) return name;
  return null;
}

/**
 * Model year from position 10. For North American VINs a letter in position 7 means the
 * 2010–2039 cycle and a digit means 1980–2009. Elsewhere that rule does not hold, so we
 * take the latest candidate that is not in the future and flag it as approximate.
 */
export function decodeModelYear(vin, now = new Date()) {
  const index = YEAR_CODES.indexOf(vin[9]);
  if (index === -1) return { year: null, approximate: true };
  const candidates = [1980 + index, 2010 + index];
  const isNorthAmerica = /^[1-5]/.test(vin);
  if (isNorthAmerica) {
    return { year: /[A-Z]/.test(vin[6]) ? candidates[1] : candidates[0], approximate: false };
  }
  const maxYear = now.getFullYear() + 1;
  const year = candidates.filter((y) => y <= maxYear).pop() ?? candidates[0];
  return { year, approximate: true };
}

/**
 * Full offline decode. `valid` is false only for malformed VINs; a wrong check digit is
 * reported but not fatal, because outside North America the check digit is optional.
 */
export function decodeVinOffline(raw, now = new Date()) {
  const vin = normalizeVin(raw);
  if (!isValidVinFormat(vin)) {
    return {
      vin,
      valid: false,
      error:
        vin.length !== 17
          ? `VIN должен содержать 17 символов, а сейчас ${vin.length}.`
          : "VIN содержит недопустимые символы (буквы I, O и Q в VIN не используются).",
    };
  }
  const expected = computeCheckDigit(vin);
  const { year, approximate } = decodeModelYear(vin, now);
  return {
    vin,
    valid: true,
    wmi: vin.slice(0, 3),
    manufacturer: lookupManufacturer(vin),
    region: lookupRegion(vin),
    modelYear: year,
    modelYearApproximate: approximate,
    serial: vin.slice(11),
    checkDigitOk: vin[8] === expected,
  };
}
