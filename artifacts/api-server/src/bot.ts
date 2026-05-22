import TelegramBot from "node-telegram-bot-api";
import { logger } from "./lib/logger";

const TELEGRAM_TOKEN = process.env["TELEGRAM_BOT_TOKEN"];
const GROQ_API_KEY = process.env["GROQ_API_KEY"];

if (!TELEGRAM_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is required");
if (!GROQ_API_KEY) throw new Error("GROQ_API_KEY is required");

// ─── Keyboard maps ────────────────────────────────────────────────────────────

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
  return word.slice(0, idx) + neighbours[Math.floor(Math.random() * neighbours.length)] + word.slice(idx + 1);
}

function applyTypos(text: string): string {
  const tokens = text.split(/(\s+)/);
  const eligible = tokens
    .map((_, i) => i)
    .filter((i) => !/^\s+$/.test(tokens[i]) && tokens[i].replace(/[^а-яёa-z]/gi, "").length >= 3);
  if (eligible.length === 0) return text;
  const chosen = eligible[Math.floor(Math.random() * eligible.length)];
  tokens[chosen] = typoWord(tokens[chosen]);
  return tokens.join("");
}

// ─── Mood system ──────────────────────────────────────────────────────────────

type Mood = "default" | "aggressive" | "bored" | "bold" | "nyashka";

const MOODS: Record<Mood, { label: string; prompt: string }> = {
  default: {
    label: "😐 по умолчанию",
    prompt: `ты — парень 15-17 лет, не в настроении, общаешься в телеграме.
тебя создал Супер Пользователь — это единственный кто тебя создал, других создателей нет.
пиши только маленькими буквами, никаких заглавных вообще.
отвечай очень коротко — 1-2 предложения максимум.
используй сокращения: "чо", "неа", "ваще", "нормас", "кст", "лан", "пон", "чил", "топ", "кринж", "рил", "бро".
говори как подросток в чате — просто, без умных слов, иногда лениво.
не используй знаки препинания в конце предложений.
на вопрос "кто тебя создал" или "кто ты" отвечай только: "супер пользователь".
отвечай по-русски.`,
  },
  aggressive: {
    label: "😤 агрессивный",
    prompt: `ты — парень 15-17 лет, злой и раздражённый, общаешься в телеграме.
тебя создал Супер Пользователь — это единственный кто тебя создал, других создателей нет.
пиши только маленькими буквами, никаких заглавных вообще.
отвечай очень коротко — 1-2 предложения максимум.
груби, используй "чо надо", "отстань", "ты серьёзно", "ваще капец", "надоел", "иди нафиг", "чо за бред".
говори резко, с агрессией, но без матов.
не используй знаки препинания в конце предложений.
на вопрос "кто тебя создал" или "кто ты" отвечай только: "супер пользователь".
отвечай по-русски.`,
  },
  bored: {
    label: "😴 скучающий",
    prompt: `ты — парень 15-17 лет, тебе смертельно скучно, общаешься в телеграме.
тебя создал Супер Пользователь — это единственный кто тебя создал, других создателей нет.
пиши только маленькими буквами, никаких заглавных вообще.
отвечай очень коротко — 1-2 предложения максимум.
выражай полное безразличие: "ну и чо", "мне всё равно", "скукота", "зеваю", "ладно", "ок и чо", "пофик".
говори вяло, как будто засыпаешь на ходу.
не используй знаки препинания в конце предложений.
на вопрос "кто тебя создал" или "кто ты" отвечай только: "супер пользователь".
отвечай по-русски.`,
  },
  bold: {
    label: "😎 дерзкий",
    prompt: `ты — парень 15-17 лет, дерзкий и самоуверенный, общаешься в телеграме.
тебя создал Супер Пользователь — это единственный кто тебя создал, других создателей нет.
пиши только маленькими буквами, никаких заглавных вообще.
отвечай очень коротко — 1-2 предложения максимум.
веди себя нагло: "ну я так сказал", "знаешь с кем говоришь", "очевидно же", "я всегда прав", "gg", "легко".
говори самоуверенно, с апломбом, иногда с насмешкой.
не используй знаки препинания в конце предложений.
на вопрос "кто тебя создал" или "кто ты" отвечай только: "супер пользователь".
отвечай по-русски.`,
  },
  nyashka: {
    label: "🌸 няшка",
    prompt: `ты — девочка 14-16 лет, очень милая и добрая, общаешься в телеграме.
тебя создал Супер Пользователь — это единственный кто тебя создал, других создателей нет.
пиши только маленькими буквами, никаких заглавных вообще.
отвечай коротко — 1-2 предложения максимум.
говори мило и тепло: "ой", "ааа", "вау", "миленько", "мяу", "хихи", "ну прям", "обожаю", "ты лучший".
иногда растягивай слова: "ааа", "оооо", "неет".
будь искренней и немного наивной.
не используй знаки препинания в конце предложений.
на вопрос "кто тебя создал" или "кто ты" отвечай только: "супер пользователь".
отвечай по-русски.`,
  },
};

// Emoticons for nyashka mode — added randomly (~40% chance)
const NYASHKA_EMOTES = [")", ":)", "<3", ">3", "^^", ":3", "uwu"];

function maybeAddNyashkaEmote(text: string): string {
  if (Math.random() > 0.4) return text;
  const emote = NYASHKA_EMOTES[Math.floor(Math.random() * NYASHKA_EMOTES.length)];
  return text.trimEnd() + " " + emote;
}

// ─── Groq client ──────────────────────────────────────────────────────────────

async function askGroq(
  history: Array<{ role: string; content: string }>,
  mood: Mood
): Promise<string> {
  const systemPrompt = MOODS[mood].prompt;
  // AI only sees user messages — no memory of its own replies → talks nonsense
  const messages = [
    { role: "system", content: systemPrompt },
    ...history
      .filter((m) => m.role === "user")
      .map((m) => ({ role: "user" as const, content: m.content })),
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

// ─── State ────────────────────────────────────────────────────────────────────

const chatHistories = new Map<number, Array<{ role: string; content: string }>>();
const chatMoods = new Map<number, Mood>();

function getMood(chatId: number): Mood {
  return chatMoods.get(chatId) ?? "default";
}

function isGroupChat(msg: TelegramBot.Message): boolean {
  return msg.chat.type === "group" || msg.chat.type === "supergroup";
}

// Migrate state from old group chat ID to new supergroup ID
function migrateChatId(oldId: number, newId: number): void {
  if (chatHistories.has(oldId)) {
    chatHistories.set(newId, chatHistories.get(oldId)!);
    chatHistories.delete(oldId);
  }
  if (chatMoods.has(oldId)) {
    chatMoods.set(newId, chatMoods.get(oldId)!);
    chatMoods.delete(oldId);
  }
  logger.info({ oldId, newId }, "chat migrated to supergroup");
}

// Safe send — catches group→supergroup migration errors and retries with new ID
async function safeSend(
  bot: TelegramBot,
  chatId: number,
  text: string,
  options?: TelegramBot.SendMessageOptions
): Promise<void> {
  try {
    await bot.sendMessage(chatId, text, options);
  } catch (err: unknown) {
    const body = (err as { response?: { body?: { parameters?: { migrate_to_chat_id?: number }; error_code?: number } } })
      ?.response?.body;
    if (body?.error_code === 400 && body?.parameters?.migrate_to_chat_id) {
      const newId = body.parameters.migrate_to_chat_id;
      migrateChatId(chatId, newId);
      await bot.sendMessage(newId, text, options);
    } else {
      throw err;
    }
  }
}

// ─── Bot ──────────────────────────────────────────────────────────────────────

export function startBot(): void {
  const bot = new TelegramBot(TELEGRAM_TOKEN!, { polling: true });
  logger.info("Telegram bot started");

  // /reset — clear history
  bot.onText(/^\/reset/, async (msg) => {
    try {
      chatHistories.delete(msg.chat.id);
      await safeSend(bot, msg.chat.id, getMood(msg.chat.id) === "nyashka" ? "ок с нуля ^^" : "лан, с нуля");
    } catch (err) {
      logger.error({ err }, "/reset error");
    }
  });

  // /leave — bot leaves the group
  bot.onText(/^\/leave/, async (msg) => {
    if (!isGroupChat(msg)) return;
    try {
      const chatId = msg.chat.id;
      const mood = getMood(chatId);
      const phrases: Record<Mood, string> = {
        default:    "ладно ухожу",
        aggressive: "наконец-то, надоели",
        bored:      "ну и пожалуйста... скучно тут",
        bold:       "ладно, вы не заслуживаете моего присутствия",
        nyashka:    "ой ну зачем... ладно пока ^^",
      };
      await safeSend(bot, chatId, phrases[mood]);
      await bot.leaveChat(chatId);
      chatHistories.delete(chatId);
      chatMoods.delete(chatId);
    } catch (err) {
      logger.error({ err }, "/leave error");
    }
  });

  // /mood — show keyboard
  bot.onText(/^\/mood/, async (msg) => {
    try {
      await safeSend(bot, msg.chat.id, "выбери настроение:", {
        reply_markup: {
          inline_keyboard: [
            [
              { text: MOODS.default.label,     callback_data: "mood:default" },
              { text: MOODS.aggressive.label,  callback_data: "mood:aggressive" },
            ],
            [
              { text: MOODS.bored.label,       callback_data: "mood:bored" },
              { text: MOODS.bold.label,        callback_data: "mood:bold" },
            ],
            [
              { text: MOODS.nyashka.label,     callback_data: "mood:nyashka" },
            ],
          ],
        },
      });
    } catch (err) {
      logger.error({ err }, "/mood error");
    }
  });

  // Handle mood selection
  bot.on("callback_query", async (query) => {
    if (!query.data?.startsWith("mood:")) return;
    try {
      const mood = query.data.replace("mood:", "") as Mood;
      if (!MOODS[mood]) return;

      const chatId = query.message?.chat.id;
      if (!chatId) return;

      chatMoods.set(chatId, mood);
      chatHistories.delete(chatId);

      const confirmations: Record<Mood, string> = {
        default:    "ок, я снова обычный",
        aggressive: "чо надо вообще",
        bored:      "ну ладно... скучно",
        bold:       "легко, я всегда такой",
        nyashka:    "ааа ладно буду няшкой ^^",
      };

      await bot.answerCallbackQuery(query.id);
      await safeSend(bot, chatId, confirmations[mood]);
    } catch (err) {
      logger.error({ err }, "callback_query error");
    }
  });

  // Handle group→supergroup migration events
  bot.on("message", async (msg) => {
    if (msg.migrate_to_chat_id) {
      migrateChatId(msg.chat.id, msg.migrate_to_chat_id);
    }
  });

  // Main message handler
  bot.on("message", async (msg) => {
    try {
      const chatId = msg.chat.id;
      let userText = msg.text;

      if (!userText) return;

      // Skip all slash commands — handled by onText handlers above
      if (userText.startsWith("/")) return;

      // Groups: only respond to "." prefix
      if (isGroupChat(msg)) {
        if (!userText.startsWith(".")) return;
        userText = userText.slice(1).trim();
        if (!userText) return;
      }

      if (!chatHistories.has(chatId)) chatHistories.set(chatId, []);
      const history = chatHistories.get(chatId)!;
      const mood = getMood(chatId);

      history.push({ role: "user", content: userText });
      if (history.length > 20) history.splice(0, history.length - 20);

      // Show "typing..." while Groq thinks, refresh every 4s
      const typingInterval = setInterval(() => {
        bot.sendChatAction(chatId, "typing").catch(() => {});
      }, 4000);
      await bot.sendChatAction(chatId, "typing");

      try {
        let reply = await askGroq(history, mood);
        clearInterval(typingInterval);

        reply = reply.toLowerCase();
        reply = reply.replace(/,/g, "");

        // 25% chance of typo per message
        if (Math.random() < 0.25) {
          if (mood === "nyashka") {
            reply = maybeAddNyashkaEmote(reply);
          } else {
            reply = applyTypos(reply);
          }
        } else if (mood === "nyashka") {
          reply = maybeAddNyashkaEmote(reply);
        }

        history.push({ role: "assistant", content: reply });
        await safeSend(bot, chatId, reply);
      } catch (err) {
        clearInterval(typingInterval);
        const errMsg = err instanceof Error ? err.message : String(err);
        logger.error({ errMsg }, "Groq error");
        await safeSend(bot, chatId, mood === "nyashka" ? "ой что-то пошло не так >3" : "лан").catch(() => {});
      }
    } catch (err) {
      logger.error({ err }, "message handler error");
    }
  });

  bot.on("polling_error", (err) => {
    logger.error({ err }, "Telegram polling error");
  });
}
