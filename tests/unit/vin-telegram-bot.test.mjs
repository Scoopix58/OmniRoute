import { test } from "node:test";
import assert from "node:assert/strict";

import {
  computeCheckDigit,
  decodeModelYear,
  decodeVinOffline,
  extractVin,
  normalizeVin,
} from "../../examples/vin-telegram-bot/vin.mjs";
import { parseNhtsaResult } from "../../examples/vin-telegram-bot/nhtsa.mjs";
import {
  createLlmPartsProvider,
  extractJson,
  normalizeEstimate,
} from "../../examples/vin-telegram-bot/parts.mjs";
import { formatReport, lookupVin } from "../../examples/vin-telegram-bot/report.mjs";
import { createBot } from "../../examples/vin-telegram-bot/bot.mjs";

const NOW = new Date("2026-12-03T00:00:00Z");
// Classic valid North American VIN (Honda Accord 2003), check digit "3".
const HONDA = "1HGCM82633A004352";

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("normalizeVin and extractVin clean up pasted input", () => {
  assert.equal(normalizeVin(" 1hgcm-8263 3a004352 "), HONDA);
  assert.equal(extractVin(`мой вин ${HONDA.toLowerCase()}, проверьте`), HONDA);
  assert.equal(extractVin("слишком короткий 1HGCM8263"), null);
});

test("check digit matches a known-good VIN", () => {
  assert.equal(computeCheckDigit(HONDA), "3");
  assert.equal(decodeVinOffline(HONDA, NOW).checkDigitOk, true);
  assert.equal(decodeVinOffline("1HGCM82643A004352", NOW).checkDigitOk, false);
});

test("model year uses position 7 in North America and latest past year elsewhere", () => {
  assert.deepEqual(decodeModelYear(HONDA, NOW), { year: 2003, approximate: false });
  assert.deepEqual(decodeModelYear("5YJ3E1EA4LF000001", NOW), { year: 2020, approximate: false });
  // European VIN, year code "6": 2006 (2036 is in the future).
  assert.deepEqual(decodeModelYear("WVWZZZ1KZ6W000001", NOW), { year: 2006, approximate: true });
  // Year code "B": 2011, not 1981.
  assert.equal(decodeModelYear("XTA21700BB0000001", NOW).year, 2011);
});

test("offline decode finds manufacturer and rejects malformed VINs", () => {
  const lada = decodeVinOffline("XTA219010C0000001", NOW);
  assert.equal(lada.valid, true);
  assert.equal(lada.manufacturer, "Lada (АвтоВАЗ)");
  assert.equal(lada.region, "Европа");
  assert.equal(decodeVinOffline("JTDBR32E720000001", NOW).manufacturer, "Toyota");

  assert.equal(decodeVinOffline("123", NOW).valid, false);
  assert.match(decodeVinOffline("1HGCM82633A00435O", NOW).error, /недопустимые/);
});

test("parseNhtsaResult maps vPIC fields and drops empty values", () => {
  const parsed = parseNhtsaResult({
    Make: "HONDA",
    Model: "Accord",
    ModelYear: "2003",
    DisplacementL: "2.998",
    EngineCylinders: "6",
    BodyClass: "Coupe",
    Trim: "",
    FuelTypePrimary: "Gasoline",
    PlantCountry: "UNITED STATES (USA)",
    ErrorText: "0 - VIN decoded clean.",
  });
  assert.equal(parsed.make, "HONDA");
  assert.equal(parsed.year, 2003);
  assert.equal(parsed.engineLiters, 3);
  assert.equal(parsed.engineCylinders, 6);
  assert.equal(parsed.trim, null);
  assert.equal(parseNhtsaResult(undefined), null);
});

test("extractJson tolerates code fences and normalizeEstimate clamps values", () => {
  const data = extractJson('```json\n{"parts":[{"name":"x","priceMin":1,"priceMax":2}]}\n```');
  assert.equal(data.parts.length, 1);
  assert.throws(() => extractJson("no json here"), /JSON/);

  const est = normalizeEstimate(
    {
      totalPartsEstimate: "30 000",
      parts: [
        { name: "Колодки", category: "Тормоза", priceMin: 3000, priceMax: 1500 },
        { name: "Фильтр", priceMin: "900 ₽" },
        { name: "" },
        null,
      ],
    },
    "RUB"
  );
  assert.equal(est.totalPartsEstimate, 30000);
  assert.equal(est.parts.length, 2);
  assert.deepEqual(est.parts[0], {
    name: "Колодки",
    category: "Тормоза",
    priceMin: 1500,
    priceMax: 3000,
  });
  assert.equal(est.parts[1].category, "Прочее");
  assert.equal(est.parts[1].priceMax, 900);
  assert.equal(est.sumMin, 2400);
  assert.equal(est.sumMax, 3900);
});

test("LLM provider calls OmniRoute chat completions with auth", async () => {
  let captured;
  const provider = createLlmPartsProvider({
    baseUrl: "http://omni.test/",
    apiKey: "sk-test",
    model: "auto",
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return jsonResponse({
        choices: [
          {
            message: {
              content:
                '{"totalPartsEstimate":25000,"parts":[{"name":"Свеча","priceMin":300,"priceMax":800}]}',
            },
          },
        ],
      });
    },
  });
  const est = await provider.estimate({ make: "HONDA", model: "Accord", year: 2003 });
  assert.equal(captured.url, "http://omni.test/v1/chat/completions");
  assert.equal(captured.init.headers.Authorization, "Bearer sk-test");
  const body = JSON.parse(captured.init.body);
  assert.equal(body.model, "auto");
  assert.match(body.messages[0].content, /model: Accord/);
  assert.equal(est.parts[0].name, "Свеча");
  assert.equal(est.totalPartsEstimate, 25000);
});

test("lookupVin survives NHTSA and parts failures and reports them", async () => {
  const result = await lookupVin("WVWZZZ1KZ6W000001", {
    now: NOW,
    fetchImpl: async () => {
      throw new Error("offline");
    },
    partsProvider: {
      estimate: async () => {
        throw new Error("boom");
      },
    },
  });
  assert.equal(result.vehicle.make, "Volkswagen");
  assert.equal(result.vehicle.year, 2006);
  assert.equal(result.warnings.length, 2);
  const text = formatReport(result);
  assert.match(text, /Volkswagen/);
  assert.match(text, /примерно/);
  assert.match(text, /NHTSA недоступна/);
});

test("formatReport renders parts, totals and escapes HTML", async () => {
  const result = await lookupVin(HONDA, {
    now: NOW,
    fetchImpl: async () =>
      jsonResponse({ Results: [{ Make: "HONDA", Model: "Accord <EX>", ModelYear: "2003" }] }),
    partsProvider: {
      estimate: async () =>
        normalizeEstimate(
          {
            totalPartsEstimate: 30000,
            parts: [
              { name: "Колодки", category: "Тормоза", priceMin: 1500, priceMax: 3000 },
              { name: "Масло", category: "ТО", priceMin: 2500, priceMax: 2500 },
            ],
          },
          "RUB"
        ),
    },
  });
  const text = formatReport(result);
  assert.match(text, /HONDA Accord &lt;EX&gt;/);
  assert.match(text, /около 30 000/);
  assert.match(text, /Колодки: 1 500 ₽ – 3 000 ₽/);
  assert.match(text, /Масло: 2 500 ₽/);
  assert.match(text, /Итого по списку:<\/b> 4 000 ₽ – 5 500 ₽/);
  assert.ok(text.length <= 4096);
});

test("formatReport explains an invalid VIN", () => {
  assert.match(formatReport({ offline: decodeVinOffline("abc", NOW) }), /17 символов/);
});

test("bot answers /start with help and a VIN with a report", async () => {
  const sent = [];
  const fetchImpl = async (url, init) => {
    if (url.startsWith("https://api.telegram.org/")) {
      sent.push({ method: url.split("/").pop(), body: JSON.parse(init.body) });
      return jsonResponse({ ok: true, result: {} });
    }
    return jsonResponse({ Results: [{ Make: "HONDA", Model: "Accord", ModelYear: "2003" }] });
  };
  const bot = createBot({ token: "T", partsProvider: null, fetchImpl, log: {} });

  await bot.handleMessage({ chat: { id: 7 }, text: "/start" });
  assert.match(sent.at(-1).body.text, /Пришлите VIN/);

  await bot.handleMessage({ chat: { id: 7 }, text: `проверь ${HONDA}` });
  const last = sent.at(-1);
  assert.equal(last.method, "sendMessage");
  assert.equal(last.body.parse_mode, "HTML");
  assert.match(last.body.text, /HONDA Accord/);
  assert.ok(sent.some((s) => s.method === "sendChatAction"));
});
