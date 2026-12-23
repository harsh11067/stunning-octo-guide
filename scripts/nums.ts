/**
 * Nothing-up-my-sleeve Ed25519 point: RFC 9380 hash-to-curve of a public string.
 * Its discrete logarithm is unknown to everyone, including us.
 */
import { ed25519_hasher } from "@noble/curves/ed25519.js";

export const NUMS_DST = "QUANTASWITCH-CANARY-V1_XMD:SHA-512_ELL2_RO_";
export const NUMS_MESSAGE =
  "QuantaSwitch canary v1 — Stellar Full Orbit 2026 — nobody knows this key";
/** The simulation canary's key is sha256 of this string. Anyone can trip it. */
export const DEMO_STRING = "QUANTASWITCH DEMO — THIS KEY IS PUBLIC";

export const numsPoint = (msg = NUMS_MESSAGE, dst = NUMS_DST): Uint8Array =>
  ed25519_hasher.hashToCurve(new TextEncoder().encode(msg), { DST: dst }).toBytes();
