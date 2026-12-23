import type { AlertSink } from "./types.ts";

async function post(url: string, body: unknown, what: string): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`${what} answered ${res.status}`);
}

export const consoleSink: AlertSink = async (a) => console.log(`[${a.severity}] ${a.text}`);
export const webhook = (url: string): AlertSink => (a) => post(url, a, "webhook");
export const telegram = (token: string, chat: string): AlertSink => (a) =>
  post(`https://api.telegram.org/bot${token}/sendMessage`, { chat_id: chat, text: a.text }, "Telegram");
