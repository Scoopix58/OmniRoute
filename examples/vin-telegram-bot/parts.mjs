// Parts list and price estimate.
//
// The default provider asks an LLM through OmniRoute's OpenAI-compatible endpoint for the
// main replaceable parts of the decoded car and a market price range for each. These are
// estimates, not catalog data: an exact parts list by VIN needs an OEM catalog (Laximo,
// Levam and similar paid services). To plug one in, add a provider with the same
// `estimate(vehicle)` contract and select it with PARTS_PROVIDER.

const MAX_PARTS = 40;

export function buildPrompt(vehicle, currency) {
  const facts = Object.entries(vehicle)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  return [
    "Ты эксперт по автозапчастям. По данным автомобиля ниже составь список основных",
    "заменяемых запчастей (расходники, ходовая, тормоза, двигатель, кузов, электрика,",
    `не более ${MAX_PARTS} позиций) с примерной рыночной ценой неоригинального аналога и`,
    `оригинала в валюте ${currency} на вторичном рынке России.`,
    "Также оцени общее число деталей в такой машине.",
    "Если модель неизвестна, исходи из марки, года и типа кузова и скажи об этом в notes.",
    "Ответь ТОЛЬКО JSON без пояснений в формате:",
    '{"model":"уточнённое название модели или null","totalPartsEstimate":число,',
    '"parts":[{"name":"...","category":"...","priceMin":число,"priceMax":число}],',
    '"notes":"короткая оговорка"}',
    "",
    "Данные автомобиля:",
    facts,
  ].join("\n");
}

/** Pull the first JSON object out of a model reply (tolerates ```json fences). */
export function extractJson(text) {
  const raw = String(text ?? "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("ИИ не вернул JSON");
  return JSON.parse(raw.slice(start, end + 1));
}

function toNumber(value) {
  const n = typeof value === "string" ? Number(value.replace(/[^\d.]/g, "")) : Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/** Validate and clamp whatever the model returned into a predictable shape. */
export function normalizeEstimate(data, currency) {
  const parts = (Array.isArray(data?.parts) ? data.parts : [])
    .filter((p) => p && typeof p.name === "string" && p.name.trim())
    .slice(0, MAX_PARTS)
    .map((p) => {
      let min = toNumber(p.priceMin);
      let max = toNumber(p.priceMax);
      if (min === null) min = max;
      if (max === null) max = min;
      if (min !== null && max !== null && min > max) [min, max] = [max, min];
      return {
        name: p.name.trim(),
        category:
          typeof p.category === "string" && p.category.trim() ? p.category.trim() : "Прочее",
        priceMin: min,
        priceMax: max,
      };
    });
  const priced = parts.filter((p) => p.priceMin !== null);
  return {
    model: typeof data?.model === "string" && data.model.trim() ? data.model.trim() : null,
    totalPartsEstimate: toNumber(data?.totalPartsEstimate),
    parts,
    sumMin: priced.reduce((s, p) => s + p.priceMin, 0),
    sumMax: priced.reduce((s, p) => s + p.priceMax, 0),
    currency,
    notes: typeof data?.notes === "string" ? data.notes.trim() : "",
    source: "llm",
  };
}

export function createLlmPartsProvider({
  baseUrl = "http://localhost:20128",
  apiKey = "",
  model = "auto",
  currency = "RUB",
  fetchImpl = fetch,
  timeoutMs = 90000,
} = {}) {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`;
  return {
    name: "llm",
    async estimate(vehicle) {
      const headers = { "Content-Type": "application/json" };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [{ role: "user", content: buildPrompt(vehicle, currency) }],
        }),
      });
      if (!res.ok) throw new Error(`OmniRoute ответил ${res.status}`);
      const body = await res.json();
      const content = body?.choices?.[0]?.message?.content;
      return normalizeEstimate(extractJson(content), currency);
    },
  };
}

export function createPartsProvider(env = process.env, fetchImpl = fetch) {
  const kind = (env.PARTS_PROVIDER || "llm").toLowerCase();
  if (kind === "llm") {
    return createLlmPartsProvider({
      baseUrl: env.OMNIROUTE_BASE_URL || undefined,
      apiKey: env.OMNIROUTE_API_KEY || undefined,
      model: env.OMNIROUTE_MODEL || undefined,
      currency: env.PRICE_CURRENCY || undefined,
      fetchImpl,
    });
  }
  throw new Error(`Неизвестный PARTS_PROVIDER: ${kind}`);
}
