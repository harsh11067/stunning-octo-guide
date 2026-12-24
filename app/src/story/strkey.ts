/**
 * Just enough strkey to decode an address, so that the front page doesn't load
 * the whole Stellar SDK. Tests check it against the SDK.
 */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16(bytes: Uint8Array): number {
  let c = 0;
  for (const b of bytes) {
    c ^= b << 8;
    for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

export function encodeG(key: Uint8Array): string {
  const p = new Uint8Array(35);
  p[0] = 48;
  p.set(key, 1);
  const c = crc16(p.subarray(0, 33));
  p[33] = c & 255;
  p[34] = c >> 8;
  let out = "";
  let v = 0;
  let n = 0;
  for (const b of p) {
    v = (v << 8) | b;
    for (n += 8; n >= 5; n -= 5) out += B32[(v >> (n - 5)) & 31];
    v &= (1 << n) - 1;
  }
  return out;
}

/** The public key in hex, or undefined if the checksum or prefix is wrong. */
export function decodeG(address: string): string | undefined {
  const out: number[] = [];
  let v = 0;
  let n = 0;
  for (const ch of address) {
    const i = B32.indexOf(ch);
    if (i < 0) return undefined;
    v = (v << 5) | i;
    n += 5;
    if (n >= 8) {
      out.push((v >> (n - 8)) & 255);
      n -= 8;
    }
    v &= (1 << n) - 1;
  }
  const c = crc16(Uint8Array.from(out.slice(0, 33)));
  if (address.length !== 56 || out[0] !== 48 || out[33] !== (c & 255) || out[34] !== c >> 8) return undefined;
  return out.slice(1, 33).map((x) => x.toString(16).padStart(2, "0")).join("");
}

export type Reading = { address: string; hex: string } | { problem: string; clear?: true };

/** Reads what someone pasted. Never keeps a secret key around. */
export function readAddress(raw: string): Reading {
  const a = raw.trim().toUpperCase();
  if (!a) return { problem: "Paste an address first, or use a random sample." };
  if (a[0] === "S" && a.length > 40)
    return { clear: true, problem: "That looks like a secret key, so it was cleared. Never paste one into a website. Use the address that starts with G." };
  if (a[0] === "C") return { problem: "C addresses are contracts, so there is no public key inside. Paste one that starts with G." };
  if (a[0] !== "G") return { problem: "Stellar account addresses start with G." };
  if (a.length !== 56) return { problem: `This has ${a.length} characters. A Stellar address has 56.` };
  const hex = decodeG(a);
  return hex ? { address: a, hex } : { problem: "The checksum does not match. Check for a typo." };
}

export const looksSecret = (s: string): boolean => /^\s*S[A-Z2-7]{40,}/i.test(s);

/** Shown on the bust before anyone types. Not anybody's account. */
export const SAMPLE = encodeG(Uint8Array.from({ length: 32 }, (_, i) => (i * 73 + 41) & 255));
