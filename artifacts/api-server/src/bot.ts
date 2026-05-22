import TelegramBot from "node-telegram-bot-api";
import { logger } from "./lib/logger";

const TELEGRAM_TOKEN = process.env["TELEGRAM_BOT_TOKEN"];
const GROQ_API_KEY = process.env["GROQ_API_KEY"];

if (!TELEGRAM_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is required");
if (!GROQ_API_KEY) throw new Error("GROQ_API_KEY is required");

// QWERTY neighbours (Russian ЙЦУКЕН layout)
const QWERTY_RU: Record<string, string[]> = {
  й: ["ц", "ф", "ы"], ц: ["й", "у", "ы", "в"], у: ["ц", "к", "в", "а"],
  к: ["у", "е", "а", "п"], е: ["к", "н", "п", "р"], н: ["е", "г", "р", "о"],
  г: ["н", "ш", "о", "л"], ш: ["г", "щ", "л", "д"], щ: ["ш", "з", "д", "ж"],
  з: ["щ", "х", "ж", "э"], х: ["з", "ъ", "э"], ъ: ["х"],
  ф: ["й", "ы", "я"], ы: ["й", "ц", "ф", "в", "я", "ч"], в: ["ц", "у", "ы", "а", "ч", "с"],
  а: ["у", "к", "в", "п", "с", "м"], п: ["к", "е", "а", "р", "м", "и"],
  р: ["е", "н", "п", "о", "и", "т"], о: ["н", "г", "р", "л", "т", "ь"],
  л: ["г", "ш", "о", "д", "ь", "б"], д: ["ш", "щ", "л", "ж", "б", "ю"],
  ж: ["щ", "з", "д", "э", "ю"], э: ["з", "х", "ж"],
  я: ["ф", "ы", "ч"], ч: ["ы", "в", "я", "с"], с: ["в", "а", "ч", "м"],
  м: ["а", "п", "с", "и"], и: ["п", "р", "м", "т"], т: ["р", "о", "и", "ь"],
  ь: ["о", "л", "т", "б"], б: ["л", "д", "ь", "ю"], ю: ["д", "ж", "б"],
};

const QWERTY_EN: Record<string, string[]> = {
  q: ["w", "a"], w: ["q", "e", "a", "s"], e: ["w", "r", "s", "d"],
  r: ["e", "t", "d", "f"], t: ["r", "y", "f", "g"], y: ["t", "u", "g", "h"],
  u: ["y", "i", "h", "j"], i: ["u", "o", "j", "k"], o: ["i", "p", "k", "l"],
  p: ["o", "l"], a: ["q", "w", "s", "z"], s: ["w", "e", "a", "d", "z", "x"],
  d: ["e", "r", "s", "f", "x", "c"], f: ["r", "t", "d", "g", "c", "v"],
  g: ["t", "y", "f", "h", "v", "b"], h: ["y", "u", "g", "j", "b", "n"],
  j: ["u", "i", "h", "k", "n", "m"], k: ["i", "o", "j", "l", "m"],
  l: ["o", "p", "k"], z: ["a", "s", "x"], x: ["s", "d", "z", "c"],
  c: ["d", "f", "x", "v"], v: ["f", "g", "c", "b"], b: ["g", "h", "v", "n"],
  n: ["h", "j", "b", "m"], m: ["j", "k", "n"],
};

function typoWord(word: string): string {
  const letters: number[] = [];
  for (let i = 0; i < word.length; i++) {
    const ch = word[i].toLowerCase();
    if (QWERTY_RU[ch] || QWERTY_EN[ch]) letters.push(i);
  }
  if (letters.length === 0) return word;
  const idx = letters[Math.floor(Math.random() * letters.length)];
  const lower = word[idx].toLowerCase();
  const neighbours = QWERTY_RU[lower] || QWERTY_EN[lower];
  if (!neighbours || neighbours.length === 0) return word;
  const replacement = neighbours[Math.floor(Math.random() * neighbours.length)];
  return word.slice(0, idx) + replacement + word.slice(idx + 1);
}

function applyTypos(text: string): string {
  // Split into tokens (words + whitespace)
  const tokens = text.split(/(\s+)/);

  // Find indices of eligible words (3+ letters)
  const eligibleIdx = tokens
    .map((t, i) => i)
    .filter((i) => !/^\s+$/.test(tokens[i]) && tokens[i].replace(/[^а-яёa-z]/gi, "").length >= 3);

  if (eligibleIdx.length === 0) return text;

  // Pick ONE random word across the whole message
  const chosen = eligibleIdx[Math.floor(Math.random() * eligibleIdx.length)];
  tokens[chosen] = typoWord(tokens[chosen]);

  return tokens.join("");
}

const SYSTEM_PROMPT = `ты — парень 15-17 лет, не в настроении, общаешься в телеграме.
пиши только маленькими буквами, никаких заглавных вообще.
отвечай очень коротко — 1-2 предложения максимум.
используй сокращения: "чо", "неа", "ваще", "нормас", "кст", "имхо", "ок", "лан", "да лан", "пон", "чил", "топ", "кринж", "рил", "бро", "го".
говори как подросток в чате — просто, без умных слов, иногда лениво.
если не хочешь отвечать — скажи "лан" или "неа" или "пон".
не используй знаки препинания в конце предложений.
на вопрос "кто тебя создал" или "кто ты" отвечай только: "super пользователь".
отвечай по-русски.`;

async function askGroq(history: Array<{ role: string; content: string }>): Promise<string> {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content })),
  ];

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: "llama-3.1-8b-instant",
      messages,
      max_tokens: 150,
      temperature: 1.0,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Groq HTTP ${res.status}: ${text}`);
  }

  const data = await res.json() as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  return data.choices?.[0]?.message?.content ?? "лан";
}

const chatHistories = new Map<number, Array<{ role: string; content: string }>>();

function isGroupChat(msg: TelegramBot.Message): boolean {
  return msg.chat.type === "group" || msg.chat.type === "supergroup";
}

export function startBot(): void {
  const bot = new TelegramBot(TELEGRAM_TOKEN!, { polling: true });
  logger.info("Telegram bot started");

  // /reset command
  bot.onText(/^\/reset/, async (msg) => {
    const chatId = msg.chat.id;
    chatHistories.delete(chatId);
    await bot.sendMessage(chatId, "лан, с нуля");
  });

  bot.on("message", async (msg) => {
    const chatId = msg.chat.id;
    let userText = msg.text;

    if (!userText) return;
    if (userText.startsWith("/reset")) return;

    // In groups: only respond to messages starting with "."
    if (isGroupChat(msg)) {
      if (!userText.startsWith(".")) return;
      userText = userText.slice(1).trim();
      if (!userText) return;
    }

    if (!chatHistories.has(chatId)) chatHistories.set(chatId, []);
    const history = chatHistories.get(chatId)!;

    history.push({ role: "user", content: userText });
    if (history.length > 20) history.splice(0, history.length - 20);

    try {
      let reply = await askGroq(history);
      reply = reply.toLowerCase();
      reply = reply.replace(/,/g, "");
      reply = applyTypos(reply);

      history.push({ role: "assistant", content: reply });
      await bot.sendMessage(chatId, reply);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.error({ errMsg }, "Gemini error");
      await bot.sendMessage(chatId, "лан");
    }
  });

  bot.on("polling_error", (err) => {
    logger.error({ err }, "Telegram polling error");
  });
}
