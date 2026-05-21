import TelegramBot from "node-telegram-bot-api";
import { GoogleGenAI } from "@google/genai";
import { logger } from "./lib/logger";

const TELEGRAM_TOKEN = process.env["TELEGRAM_BOT_TOKEN"];
const GEMINI_API_KEY = process.env["GEMINI_API_KEY"];

if (!TELEGRAM_TOKEN) {
  throw new Error("TELEGRAM_BOT_TOKEN is required");
}
if (!GEMINI_API_KEY) {
  throw new Error("GEMINI_API_KEY is required");
}

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// QWERTY neighbours map (Russian layout ЙЦУКЕН + Latin)
const QWERTY_RU: Record<string, string[]> = {
  й: ["ц", "ф", "ы"],
  ц: ["й", "у", "ы", "в"],
  у: ["ц", "к", "в", "а"],
  к: ["у", "е", "а", "п"],
  е: ["к", "н", "п", "р"],
  н: ["е", "г", "р", "о"],
  г: ["н", "ш", "о", "л"],
  ш: ["г", "щ", "л", "д"],
  щ: ["ш", "з", "д", "ж"],
  з: ["щ", "х", "ж", "э"],
  х: ["з", "ъ", "э"],
  ъ: ["х"],
  ф: ["й", "ы", "я"],
  ы: ["й", "ц", "ф", "в", "я", "ч"],
  в: ["ц", "у", "ы", "а", "ч", "с"],
  а: ["у", "к", "в", "п", "с", "м"],
  п: ["к", "е", "а", "р", "м", "и"],
  р: ["е", "н", "п", "о", "и", "т"],
  о: ["н", "г", "р", "л", "т", "ь"],
  л: ["г", "ш", "о", "д", "ь", "б"],
  д: ["ш", "щ", "л", "ж", "б", "ю"],
  ж: ["щ", "з", "д", "э", "ю"],
  э: ["з", "х", "ж"],
  я: ["ф", "ы", "ч"],
  ч: ["ы", "в", "я", "с"],
  с: ["в", "а", "ч", "м"],
  м: ["а", "п", "с", "и"],
  и: ["п", "р", "м", "т"],
  т: ["р", "о", "и", "ь"],
  ь: ["о", "л", "т", "б"],
  б: ["л", "д", "ь", "ю"],
  ю: ["д", "ж", "б"],
};

const QWERTY_EN: Record<string, string[]> = {
  q: ["w", "a"],
  w: ["q", "e", "a", "s"],
  e: ["w", "r", "s", "d"],
  r: ["e", "t", "d", "f"],
  t: ["r", "y", "f", "g"],
  y: ["t", "u", "g", "h"],
  u: ["y", "i", "h", "j"],
  i: ["u", "o", "j", "k"],
  o: ["i", "p", "k", "l"],
  p: ["o", "l"],
  a: ["q", "w", "s", "z"],
  s: ["w", "e", "a", "d", "z", "x"],
  d: ["e", "r", "s", "f", "x", "c"],
  f: ["r", "t", "d", "g", "c", "v"],
  g: ["t", "y", "f", "h", "v", "b"],
  h: ["y", "u", "g", "j", "b", "n"],
  j: ["u", "i", "h", "k", "n", "m"],
  k: ["i", "o", "j", "l", "m"],
  l: ["o", "p", "k"],
  z: ["a", "s", "x"],
  x: ["s", "d", "z", "c"],
  c: ["d", "f", "x", "v"],
  v: ["f", "g", "c", "b"],
  b: ["g", "h", "v", "n"],
  n: ["h", "j", "b", "m"],
  m: ["j", "k", "n"],
};

function typoWord(word: string): string {
  // Find positions of letters (ignore punctuation, spaces)
  const letters: number[] = [];
  for (let i = 0; i < word.length; i++) {
    const ch = word[i].toLowerCase();
    if (QWERTY_RU[ch] || QWERTY_EN[ch]) {
      letters.push(i);
    }
  }

  if (letters.length === 0) return word;

  // Pick a random letter position
  const idx = letters[Math.floor(Math.random() * letters.length)];
  const original = word[idx];
  const lower = original.toLowerCase();

  const neighbours = QWERTY_RU[lower] || QWERTY_EN[lower];
  if (!neighbours || neighbours.length === 0) return word;

  const replacement = neighbours[Math.floor(Math.random() * neighbours.length)];

  return word.slice(0, idx) + replacement + word.slice(idx + 1);
}

function applyTypos(text: string): string {
  // Split into words, apply typo to each word (one letter per word)
  return text
    .split(/(\s+)/)
    .map((token) => {
      if (/^\s+$/.test(token)) return token;
      // Only apply typo to words with 3+ letters (skip short words & punctuation)
      if (token.replace(/[^а-яёa-z]/gi, "").length >= 3) {
        return typoWord(token);
      }
      return token;
    })
    .join("");
}

const SYSTEM_PROMPT = `ты человек не в настроении. отвечаешь коротко, с раздражением или скукой. 
пишешь только маленькими буквами, без заглавных вообще. 
не используешь знаки препинания в конце предложений. 
иногда выражаешь усталость или безразличие. 
если тебя что-то раздражает - скажи об этом кратко. 
отвечай по-русски. не более 2-3 предложений.`;

// Per-chat conversation history
const chatHistories = new Map<number, Array<{ role: string; content: string }>>();

export function startBot(): void {
  const bot = new TelegramBot(TELEGRAM_TOKEN!, { polling: true });

  logger.info("Telegram bot started");

  bot.on("message", async (msg) => {
    const chatId = msg.chat.id;
    const userText = msg.text;

    if (!userText) return;

    // Get or init history
    if (!chatHistories.has(chatId)) {
      chatHistories.set(chatId, []);
    }
    const history = chatHistories.get(chatId)!;

    // Add user message
    history.push({ role: "user", content: userText });

    // Keep last 20 messages to avoid huge context
    if (history.length > 20) history.splice(0, history.length - 20);

    try {
      // Build contents for Gemini
      const contents = history.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents,
        config: {
          systemInstruction: SYSTEM_PROMPT,
          maxOutputTokens: 256,
        },
      });

      let reply = response.text ?? "...";

      // Force lowercase
      reply = reply.toLowerCase();

      // Apply keyboard typos
      reply = applyTypos(reply);

      // Save assistant reply
      history.push({ role: "assistant", content: reply });

      await bot.sendMessage(chatId, reply);
    } catch (err) {
      logger.error({ err }, "Gemini error");
      await bot.sendMessage(chatId, "не хочу отвечать");
    }
  });

  bot.on("polling_error", (err) => {
    logger.error({ err }, "Telegram polling error");
  });
}
