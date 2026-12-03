// Ties the pieces together: offline decode → NHTSA → parts estimate → Telegram HTML text.

import { decodeVinOffline } from "./vin.mjs";
import { decodeVinNhtsa } from "./nhtsa.mjs";

const TELEGRAM_LIMIT = 4096;

export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function money(n, currency) {
  const symbol = currency === "RUB" ? "₽" : currency;
  return `${Math.round(n).toLocaleString("ru-RU").replace(/ /g, " ")} ${symbol}`;
}

function range(min, max, currency) {
  if (min === null || min === undefined) return "цена неизвестна";
  return min === max ? money(min, currency) : `${money(min, currency)} – ${money(max, currency)}`;
}

/** Merge offline and NHTSA data; NHTSA wins where it has a value. */
export function buildVehicle(offline, nhtsa) {
  return {
    vin: offline.vin,
    make: nhtsa?.make ?? offline.manufacturer,
    model: nhtsa?.model ?? null,
    year: nhtsa?.year ?? offline.modelYear,
    trim: nhtsa?.trim ?? null,
    bodyClass: nhtsa?.bodyClass ?? null,
    engineLiters: nhtsa?.engineLiters ?? null,
    engineCylinders: nhtsa?.engineCylinders ?? null,
    fuelType: nhtsa?.fuelType ?? null,
    driveType: nhtsa?.driveType ?? null,
    transmission: nhtsa?.transmission ?? null,
    plantCountry: nhtsa?.plantCountry ?? offline.region,
  };
}

/**
 * Look a VIN up end to end. Network failures in NHTSA or the parts provider do not
 * abort the lookup; they are collected in `warnings` so the user still gets what we have.
 */
export async function lookupVin(rawVin, { partsProvider, fetchImpl = fetch, now } = {}) {
  const offline = decodeVinOffline(rawVin, now);
  if (!offline.valid) return { offline };

  const warnings = [];
  let nhtsa = null;
  try {
    nhtsa = await decodeVinNhtsa(offline.vin, { fetchImpl });
  } catch {
    warnings.push("База NHTSA недоступна, данные только из самого VIN.");
  }
  const vehicle = buildVehicle(offline, nhtsa);

  let parts = null;
  if (partsProvider) {
    try {
      parts = await partsProvider.estimate(vehicle);
    } catch {
      warnings.push("Не удалось получить список запчастей и цены.");
    }
  }
  return { offline, vehicle, parts, warnings };
}

export function formatReport({ offline, vehicle, parts, warnings = [] }) {
  if (!offline.valid) return `❌ ${escapeHtml(offline.error)}`;

  const lines = [`🚗 <b>VIN ${escapeHtml(offline.vin)}</b>`, ""];
  const model = vehicle.model ?? parts?.model;
  const title = [vehicle.make, model].filter(Boolean).join(" ") || "Марка не определена";
  lines.push(
    `<b>Модель:</b> ${escapeHtml(title)}${model && !vehicle.model ? " (по оценке ИИ)" : ""}`
  );
  if (vehicle.year) {
    lines.push(
      `<b>Год:</b> ${vehicle.year}${!vehicle.model && offline.modelYearApproximate ? " (примерно)" : ""}`
    );
  }
  const engine = [
    vehicle.engineLiters ? `${vehicle.engineLiters} л` : null,
    vehicle.engineCylinders ? `${vehicle.engineCylinders} цил.` : null,
    vehicle.fuelType,
  ].filter(Boolean);
  if (engine.length) lines.push(`<b>Двигатель:</b> ${escapeHtml(engine.join(", "))}`);
  if (vehicle.bodyClass) lines.push(`<b>Кузов:</b> ${escapeHtml(vehicle.bodyClass)}`);
  if (vehicle.plantCountry) lines.push(`<b>Производство:</b> ${escapeHtml(vehicle.plantCountry)}`);
  if (!offline.checkDigitOk && /^[1-5]/.test(offline.vin)) {
    lines.push("⚠️ Контрольная цифра VIN не сходится, проверьте номер.");
  }

  if (parts) {
    lines.push("");
    if (parts.totalPartsEstimate) {
      lines.push(
        `<b>Деталей в автомобиле:</b> около ${parts.totalPartsEstimate.toLocaleString("ru-RU").replace(/ /g, " ")}`
      );
    }
    lines.push(`<b>Основные запчасти (${parts.parts.length}):</b>`);
    let category = null;
    for (const p of parts.parts) {
      if (p.category !== category) {
        category = p.category;
        lines.push(`\n<i>${escapeHtml(category)}</i>`);
      }
      lines.push(`• ${escapeHtml(p.name)}: ${range(p.priceMin, p.priceMax, parts.currency)}`);
    }
    if (parts.sumMin) {
      lines.push(
        "",
        `<b>Итого по списку:</b> ${range(parts.sumMin, parts.sumMax, parts.currency)}`
      );
    }
    lines.push(
      "",
      "<i>Цены и состав примерные (оценка ИИ), не каталог производителя. Перед покупкой сверяйте артикулы по VIN.</i>"
    );
    if (parts.notes) lines.push(`<i>${escapeHtml(parts.notes)}</i>`);
  }

  for (const w of warnings) lines.push("", `⚠️ ${escapeHtml(w)}`);
  return truncate(lines.join("\n"));
}

function truncate(text) {
  if (text.length <= TELEGRAM_LIMIT) return text;
  const cut = text.slice(0, TELEGRAM_LIMIT - 20);
  return `${cut.slice(0, cut.lastIndexOf("\n"))}\n…`;
}
