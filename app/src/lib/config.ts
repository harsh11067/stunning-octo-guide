import { Networks } from "@stellar/stellar-sdk";
import deployments from "../../../deployments.json";

export const d = deployments;
export const PASSPHRASE = Networks.TESTNET;
export const RPC_URL = import.meta.env.VITE_RPC_URL || "https://soroban-testnet.stellar.org";
export const HORIZON_URL = import.meta.env.VITE_HORIZON_URL || "https://horizon-testnet.stellar.org";
/** Only the Radar reads Mainnet, and only from here. */
export const MAINNET_HORIZON_URL = "https://horizon.stellar.org";
/** Ledgers per day at five seconds each. */
export const DAY = 17_280;
export const XLM = 10_000_000n;

export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const idUrl = (id: string) => `https://stellar.expert/explorer/testnet/${id[0] === "C" ? "contract" : "account"}/${id}`;
export const short = (id: string) => `${id.slice(0, 5)}…${id.slice(-5)}`;

/** Stroops as people read them: 1,234.5 */
export function xlm(n: bigint): string {
  const whole = (n / XLM).toLocaleString("en-US");
  const frac = (n % XLM).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}
/** What someone typed, in stroops. Undefined unless it is a positive amount. */
export function parseXlm(s: string): bigint | undefined {
  const m = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(s.trim().replaceAll(",", ""));
  if (!m) return undefined;
  const n = BigInt(m[1]!) * XLM + BigInt((m[2] ?? "").padEnd(7, "0"));
  return n > 0n ? n : undefined;
}
/** Roughly how long a number of ledgers lasts. */
export function span(ledgers: number): string {
  const s = Math.max(0, ledgers) * 5;
  const [n, unit] = s < 5400 ? [s / 60, "minute"] : s < 172_800 ? [s / 3600, "hour"] : s < 63_072_000 ? [s / 86_400, "day"] : [s / 31_536_000, "year"];
  const r = Math.max(1, Math.round(n));
  return `${r} ${unit}${r === 1 ? "" : "s"}`;
}
