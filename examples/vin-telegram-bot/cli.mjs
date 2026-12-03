#!/usr/bin/env node
// Check a VIN from the terminal without Telegram:
//   node examples/vin-telegram-bot/cli.mjs WVWZZZ1KZ6W000001
// Add --no-parts to skip the parts/price estimate (no OmniRoute needed).

import { createPartsProvider } from "./parts.mjs";
import { formatReport, lookupVin } from "./report.mjs";

const args = process.argv.slice(2);
const vin = args.find((a) => !a.startsWith("--"));
if (!vin) {
  console.error("Использование: node cli.mjs <VIN> [--no-parts]");
  process.exit(1);
}
const partsProvider = args.includes("--no-parts") ? null : createPartsProvider();
const result = await lookupVin(vin, { partsProvider });
console.log(
  formatReport(result)
    .replace(/<\/?(b|i|code)>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
);
