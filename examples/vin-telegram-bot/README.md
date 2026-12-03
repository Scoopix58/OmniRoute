# VIN-бот для Telegram

Бот принимает VIN и отвечает:

- марка, модель, год, двигатель, кузов, страна производства;
- примерное число деталей в автомобиле;
- список основных запчастей с примерной рыночной ценой и итоговой суммой.

Зависимостей нет: нужен только Node.js 22+ и запущенный OmniRoute.

## Откуда берутся данные

| Что                      | Источник                                                            | Точность                                                       |
| ------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| Марка, регион, год       | Сам VIN (WMI и 10-й символ), без сети                               | Марка точная для известных WMI, год вне США примерный          |
| Модель, двигатель, кузов | [NHTSA vPIC](https://vpic.nhtsa.dot.gov/api/), бесплатно, без ключа | Хорошо для машин рынка США, для Европы и РФ часто только марка |
| Запчасти, их число, цены | ИИ через OmniRoute (`/v1/chat/completions`)                         | Оценка, не каталог производителя                               |

Точного перечня деталей по VIN в бесплатном доступе нет: он есть только в платных
каталогах (Laximo, Levam и подобных). Бот сделан так, чтобы такой каталог можно было
подключить отдельным провайдером (см. ниже), не меняя остальное.

## Запуск

1. Создайте бота у [@BotFather](https://t.me/BotFather) и скопируйте токен.
2. Запустите OmniRoute (`npm run dev`) и создайте API-ключ в дашборде.
3. Запустите бота:

```bash
TELEGRAM_BOT_TOKEN=123456:ABC... \
OMNIROUTE_API_KEY=sk-... \
node examples/vin-telegram-bot/bot.mjs
```

Проверить VIN из терминала, без Telegram:

```bash
node examples/vin-telegram-bot/cli.mjs WVWZZZ1KZ6W000001             # с запчастями
node examples/vin-telegram-bot/cli.mjs WVWZZZ1KZ6W000001 --no-parts  # без OmniRoute
```

## Переменные окружения

| Переменная           | По умолчанию             | Назначение                                     |
| -------------------- | ------------------------ | ---------------------------------------------- |
| `TELEGRAM_BOT_TOKEN` | (обязательно для бота)   | Токен от @BotFather                            |
| `OMNIROUTE_BASE_URL` | `http://localhost:20128` | Адрес OmniRoute                                |
| `OMNIROUTE_API_KEY`  | пусто                    | Ключ OmniRoute, если включён `REQUIRE_API_KEY` |
| `OMNIROUTE_MODEL`    | `auto`                   | Модель или комбо для оценки запчастей          |
| `PRICE_CURRENCY`     | `RUB`                    | Валюта цен                                     |
| `PARTS_PROVIDER`     | `llm`                    | Источник запчастей                             |

## Как подключить платный каталог

Провайдер запчастей это объект с методом `estimate(vehicle)`, который возвращает
`{ model, totalPartsEstimate, parts: [{ name, category, priceMin, priceMax }], sumMin, sumMax, currency, notes }`.
Добавьте свой вариант в `createPartsProvider()` в [`parts.mjs`](parts.mjs) и выберите его
через `PARTS_PROVIDER`.

## Файлы

- `vin.mjs` — проверка VIN, контрольная цифра, производитель по WMI, год выпуска.
- `nhtsa.mjs` — запрос к NHTSA vPIC.
- `parts.mjs` — оценка запчастей и цен через OmniRoute.
- `report.mjs` — сборка результата и текст ответа.
- `bot.mjs` — Telegram-бот (long polling).
- `cli.mjs` — проверка из терминала.

Тесты: `node --test tests/unit/vin-telegram-bot.test.mjs`.
