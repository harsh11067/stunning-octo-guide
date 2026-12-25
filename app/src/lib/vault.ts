/**
 * Keys at rest: one AES-256-GCM blob in localStorage. The key that opens it
 * comes from a passkey or from a password (scrypt), and is never stored.
 */
import { hkdf } from "@noble/hashes/hkdf.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { PqKey, fromHex, toHex, utf8 } from "@quantaswitch/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import type { Passkey, PasskeyRef } from "./passkey.ts";

type Bytes = Uint8Array<ArrayBuffer>;
const KEY = "quantaswitch.vault";
const SCRYPT = { N: 2 ** 16, r: 8, p: 1, dkLen: 32 };

export interface Secrets {
  /** The account's Ed25519 key. */
  classical: string;
  /** A Friendbot-funded key that only pays fees. */
  fee: string;
  /** Missing while the passkey itself yields the ML-DSA key. */
  pqSeed?: string;
  /** The replacement key, kept from before it is used until the chain has it. */
  nextPqSeed?: string;
  /** A signed break-glass call. It must be resent as is, never signed again. */
  rescue?: { func: string; auth: string[]; root: string; until: number };
  /** The throwaway G-account of the ceremony. */
  source?: string;
  sessions: Record<string, string>;
}

type Lock = { kind: "password" } | ({ kind: "passkey" } & PasskeyRef);
interface Stored {
  v: 1;
  lock: Lock;
  salt: string;
  iv: string;
  data: string;
}

const read = (): Stored | undefined => {
  const raw = localStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as Stored) : undefined;
};
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

async function seal(master: Uint8Array, salt: Uint8Array): Promise<CryptoKey> {
  const raw = hkdf(sha256, master, salt, utf8("quantaswitch/vault/v1"), 32) as Bytes;
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export class Vault {
  readonly secrets: Secrets;
  readonly #kek: CryptoKey;
  readonly #head: Pick<Stored, "v" | "lock" | "salt">;
  readonly #passkeySecret?: Uint8Array;

  private constructor(secrets: Secrets, kek: CryptoKey, head: Pick<Stored, "v" | "lock" | "salt">, passkeySecret?: Uint8Array) {
    this.secrets = secrets;
    this.#kek = kek;
    this.#head = head;
    this.#passkeySecret = passkeySecret;
  }

  static get lock(): Lock["kind"] | undefined {
    return read()?.lock.kind;
  }

  /** The passkey that opens it, if one does. */
  static get passkey(): PasskeyRef | undefined {
    const lock = read()?.lock;
    return lock?.kind === "passkey" ? lock : undefined;
  }

  /** Locks with a password, or with a passkey, which then also yields the ML-DSA key. */
  static async create(key: string | Passkey): Promise<Vault> {
    if (read()) throw new Error("This browser already holds an account.");
    const salt = random(16);
    const secrets: Secrets = { classical: Keypair.random().secret(), fee: Keypair.random().secret(), sessions: {} };
    let lock: Lock = { kind: "password" };
    let master: Uint8Array;
    if (typeof key !== "string") {
      lock = { kind: "passkey", ...key.ref };
      master = key.secret;
    } else {
      secrets.pqSeed = toHex(random(32));
      master = await scryptAsync(utf8(key.normalize("NFKC")), salt, SCRYPT);
    }
    const vault = new Vault(secrets, await seal(master, salt), { v: 1, lock, salt: toHex(salt) }, typeof key === "string" ? undefined : master);
    await vault.save();
    return vault;
  }

  /** Takes the password, or what the passkey gave. */
  static async open(key: string | Uint8Array): Promise<Vault> {
    const s = read();
    if (!s) throw new Error("There is no account in this browser.");
    const salt = fromHex(s.salt);
    const master = typeof key === "string" ? await scryptAsync(utf8(key.normalize("NFKC")), salt, SCRYPT) : key;
    const kek = await seal(master, salt);
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromHex(s.iv) as Bytes }, kek, fromHex(s.data) as Bytes);
    } catch {
      throw new Error(s.lock.kind === "passkey" ? "That passkey doesn't open this account." : "Wrong password.");
    }
    return new Vault(JSON.parse(new TextDecoder().decode(plain)), kek, { v: 1, lock: s.lock, salt: s.salt }, s.lock.kind === "passkey" ? master : undefined);
  }

  static forget(): void {
    localStorage.removeItem(KEY);
  }

  async save(change: Partial<Secrets> = {}): Promise<void> {
    Object.assign(this.secrets, change);
    const iv = random(12);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.#kek, utf8(JSON.stringify(this.secrets)) as Bytes);
    localStorage.setItem(KEY, JSON.stringify({ ...this.#head, iv: toHex(iv), data: toHex(new Uint8Array(data)) } satisfies Stored));
  }

  get classical(): Keypair {
    return Keypair.fromSecret(this.secrets.classical);
  }
  get fee(): Keypair {
    return Keypair.fromSecret(this.secrets.fee);
  }

  #pq?: { seed: string | undefined; key: PqKey };
  get pq(): PqKey {
    const seed = this.secrets.pqSeed;
    if (!this.#pq || this.#pq.seed !== seed)
      this.#pq = { seed, key: seed ? PqKey.fromSeed(fromHex(seed)) : PqKey.fromPasskeyPrf(this.#passkeySecret!) };
    return this.#pq.key;
  }

  /**
   * The next ML-DSA key. It is saved before any transaction uses it, and a retry
   * gets the same one, because the first attempt may have landed after all.
   */
  async nextPq(): Promise<PqKey> {
    if (!this.secrets.nextPqSeed) await this.save({ nextPqSeed: toHex(random(32)) });
    return PqKey.fromSeed(fromHex(this.secrets.nextPqSeed!));
  }
  /** Makes the next key current once the chain says that it is. */
  async promote(pqHash: string | undefined): Promise<void> {
    const next = this.secrets.nextPqSeed;
    if (!next || toHex(PqKey.fromSeed(fromHex(next)).ref.pk_hash) !== pqHash) return;
    await this.save({ pqSeed: next, nextPqSeed: undefined, rescue: undefined, sessions: {} });
  }
}
