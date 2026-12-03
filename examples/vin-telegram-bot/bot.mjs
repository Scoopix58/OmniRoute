#!/usr/bin/env node
// Telegram bot: send it a VIN, get the model, main parts and approximate prices.
// Zero dependencies: long-polls the Telegram Bot API with the global fetch (Node 22+).
//
//   TELEGRAM_BOT_TOKEN=123:abc OMNIROUTE_API_KEY=sk-... node examples/vin-telegram-bot/bot.mjs

import { pathToFileURL } from "node:url";

import { extractVin, normalizeVin } from "./vin.mjs";
import { createPartsProvider } from "./parts.mjs";
import { formatReport, lookupVin } from "./report.mjs";

const HELP = [
  "Пришлите VIN (17 символов), и я покажу:",
  "• марку, модель, год и двигатель;",
  "• примерное число деталей в машине;",
  "• основные запчасти и их примерную рыночную цену.",
  "",
  "Пример: <code>WVWZZZ1KZ6W000001</code>",
].join("\n");

export function createBot({ token, partsProvider, fetchImpl = fetch, log = console }) {
  const api = async (method, payload) => {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!body.ok) throw new Error(`Telegram ${method}: ${body.description ?? res.status}`);
    return body.result;
  };

  const reply = (chatId, text) =>
    api("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });

  async function handleMessage(message) {
    const text = message?.text;
    const chatId = message?.chat?.id;
    if (!text || chatId === undefined) return;

    if (/^\/(start|help)\b/.test(text)) return reply(chatId, HELP);

    const vin = extractVin(text) ?? normalizeVin(text.replace(/^\/vin\b/, ""));
    await api("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
    const result = await lookupVin(vin, { partsProvider, fetchImpl });
    return reply(chatId, formatReport(result));
  }

  async function run({ signal } = {}) {
    let offset = 0;
    log.info?.("VIN-бот запущен, жду сообщений…");
    while (!signal?.aborted) {
      let updates = [];
      try {
        updates = await api("getUpdates", { offset, timeout: 30, allowed_updates: ["message"] });
      } catch (err) {
        log.error?.(`getUpdates: ${err.message}`);
        await new Promise((r) => setTimeout(r, 5000));
        continue;
      }
      for (const update of updates) {
        offset = update.update_id + 1;
        handleMessage(update.message).catch((err) => log.error?.(`message: ${err.message}`));
      }
    }
  }

  return { handleMessage, run };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.error("Задайте TELEGRAM_BOT_TOKEN (токен от @BotFather).");
    process.exit(1);
  }
  createBot({ token, partsProvider: createPartsProvider() }).run();
}
