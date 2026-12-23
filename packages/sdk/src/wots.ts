import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, equal, utf8 } from "./bytes.ts";

export const WOTS_CHAINS = 67;
const STEPS = 15;
const TAG_STEP = utf8("QSW");
const TAG_ROOT = utf8("QSR");

export interface WotsSignature {
  root_id: Uint8Array;
  chains: Uint8Array;
}

/** 64 base-16 message digits, then 3 checksum digits. */
export function wotsDigits(msg: Uint8Array): number[] {
  if (msg.length !== 32) throw new Error("WOTS signs 32-byte messages");
  const d = Array.from(msg).flatMap((b) => [b >> 4, b & 15]);
  const sum = d.reduce((n, x) => n + STEPS - x, 0);
  return [...d, (sum >> 8) & 15, (sum >> 4) & 15, sum & 15];
}

/**
 * Break-glass key: hash-based, and strictly one-time. Signatures over two
 * different messages would let anyone forge a third, so an instance refuses to
 * sign a second message. If a transaction fails to land, resubmit the *same*
 * signed entry instead of signing a new one.
 */
export class WotsKey {
  readonly rootId: Uint8Array;
  readonly root: Uint8Array;
  readonly #secrets: Uint8Array[];
  #signed?: Uint8Array;

  private constructor(seed: Uint8Array) {
    const derive = (info: Uint8Array, n: number) => hkdf(sha256, seed, undefined, info, n);
    this.rootId = derive(utf8("qs-wots-id"), 16);
    this.#secrets = Array.from({ length: WOTS_CHAINS }, (_, i) =>
      derive(concat(utf8("qs-wots"), Uint8Array.of(i)), 32),
    );
    const ends = this.#secrets.map((s, i) => this.#walk(i, STEPS, s));
    this.root = sha256(concat(TAG_ROOT, this.rootId, ...ends));
  }

  static fromSeed(seed: Uint8Array): WotsKey {
    if (seed.length !== 32) throw new Error("the break-glass seed must be 32 bytes");
    return new WotsKey(seed);
  }

  sign(msg: Uint8Array): WotsSignature {
    if (this.#signed && !equal(this.#signed, msg))
      throw new Error("this break-glass key has already signed a different message");
    const chains = concat(...wotsDigits(msg).map((d, i) => this.#walk(i, d, this.#secrets[i]!)));
    this.#signed = msg.slice();
    return { root_id: this.rootId, chains };
  }

  #walk(chain: number, to: number, start: Uint8Array): Uint8Array {
    let x = start;
    for (let j = 0; j < to; j++)
      x = sha256(concat(TAG_STEP, this.rootId, Uint8Array.of(chain, j), x));
    return x;
  }
}
