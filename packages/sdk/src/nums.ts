/**
 * Nothing-up-my-sleeve points: RFC 9380 hash-to-curve of a public string. Their
 * discrete logarithms are unknown to everyone, including us.
 */
import { ed25519_hasher } from "@noble/curves/ed25519.js";
import { p256_hasher } from "@noble/curves/nist.js";

export const NUMS_DST = "QUANTASWITCH-CANARY-V1_XMD:SHA-512_ELL2_RO_";
export const NUMS_MESSAGE =
  "QuantaSwitch canary v1 — Stellar Full Orbit 2026 — nobody knows this key";

export const numsPoint = (msg = NUMS_MESSAGE, dst = NUMS_DST): Uint8Array =>
  ed25519_hasher.hashToCurve(new TextEncoder().encode(msg), { DST: dst }).toBytes();

export const P256_DST = "QUANTASWITCH-CANARY-V1_P256_XMD:SHA-256_SSWU_RO_";
export const P256_MESSAGE =
  "QuantaSwitch canary v1, P-256 — Stellar Full Orbit 2026 — nobody knows this key";

/** Uncompressed, as the Soroban host wants it. */
export const p256Point = (msg = P256_MESSAGE, dst = P256_DST): Uint8Array =>
  p256_hasher.hashToCurve(new TextEncoder().encode(msg), { DST: dst }).toBytes(false);
