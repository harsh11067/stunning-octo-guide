/**
 * Connects watchtower alerts to a Telegram chat. Needs TELEGRAM_BOT_TOKEN in
 * .env. Prints a code, waits until that code is sent to the bot, saves the chat
 * id in .env and sends a test message. The code matters: anyone can write to a
 * bot, and alerts must not go to a stranger.
 */
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { telegram } from "../packages/watchtower/src/sinks.ts";

const ENV = new URL("../.env", import.meta.url);
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("Put TELEGRAM_BOT_TOKEN=… in .env first. @BotFather gives you one.");

async function call<T>(method: string): Promise<T> {
  // The URL holds the token, so it must stay out of any error message.
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { signal: AbortSignal.timeout(40_000) }).catch(() => undefined);
  if (!res) throw new Error("Telegram can't be reached.");
  if (res.status === 401 || res.status === 404) throw new Error("Telegram doesn't accept this token. Copy the current one from @BotFather.");
  if (!res.ok) throw new Error(`Telegram answered ${res.status}.`);
  return ((await res.json()) as { result: T }).result;
}

interface Update {
  update_id: number;
  message?: { text?: string; chat: { id: number } };
}

try {
  const { username } = await call<{ username: string }>("getMe");
  const code = `${crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000}`.padStart(6, "0");
  console.log(`Open https://t.me/${username} , press Start, and send this code: ${code}\nWaiting up to 5 minutes…`);
  let offset = 0;
  let chat: number | undefined;
  for (const end = Date.now() + 300_000; chat === undefined && Date.now() < end; ) {
    for (const u of await call<Update[]>(`getUpdates?timeout=25&offset=${offset}`)) {
      offset = u.update_id + 1;
      if (u.message?.text?.trim() === code) chat = u.message.chat.id;
    }
  }
  if (chat === undefined) throw new Error("The code didn't arrive. Run this again.");
  const lines = readFileSync(ENV, "utf8").split("\n").filter((l) => l && !l.startsWith("TELEGRAM_CHAT_ID="));
  writeFileSync(ENV, `${[...lines, `TELEGRAM_CHAT_ID=${chat}`].join("\n")}\n`);
  chmodSync(ENV, 0o600);
  await telegram(token, `${chat}`)({ key: "test", severity: "warning", text: "QuantaSwitch is connected. Watchtower alerts will arrive here." });
  console.log("Connected. A test message is in the chat. Start the alerts with: npm run watchtower");
} catch (e) {
  console.error(`✘ ${(e as Error).message}`);
  process.exitCode = 1;
}
