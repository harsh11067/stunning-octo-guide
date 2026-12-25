import { createDecipheriv, hkdfSync, scryptSync } from "node:crypto";
import { WotsKey, toHex } from "@quantaswitch/sdk";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { beforeEach, expect, test, vi } from "vitest";
import { parseXlm, span, xlm } from "../src/lib/config.ts";
import { newSheet, sheetKey } from "../src/lib/sheet.ts";
import { Vault } from "../src/lib/vault.ts";
import { SAMPLE, decodeG, encodeG, looksSecret, readAddress } from "../src/story/strkey.ts";

const disk = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => disk.get(k) ?? null,
  setItem: (k: string, v: string) => void disk.set(k, v),
  removeItem: (k: string) => void disk.delete(k),
});
beforeEach(() => disk.clear());

test("the front page's strkey decoder agrees with the Stellar SDK", () => {
  for (let i = 0; i < 200; i++) {
    const k = Keypair.random();
    expect(decodeG(k.publicKey())).toBe(toHex(k.rawPublicKey()));
    expect(encodeG(k.rawPublicKey())).toBe(k.publicKey());
  }
  expect(StrKey.isValidEd25519PublicKey(SAMPLE)).toBe(true);
});

test("any single changed character is noticed", () => {
  const a = Keypair.random().publicKey();
  for (let i = 1; i < a.length; i++) {
    const typo = a.slice(0, i) + (a[i] === "B" ? "C" : "B") + a.slice(i + 1);
    expect(decodeG(typo), typo).toBeUndefined();
  }
});

test("secret keys are recognised, whatever their case or spacing", () => {
  const s = Keypair.random().secret();
  for (const text of [s, ` ${s}\n`, s.toLowerCase()]) {
    expect(looksSecret(text)).toBe(true);
    expect(readAddress(text)).toMatchObject({ clear: true });
  }
  expect(looksSecret(Keypair.random().publicKey())).toBe(false);
});

test("amounts survive a round trip, and nonsense is refused", () => {
  for (const [text, stroops] of [["1", 10_000_000n], ["0.0000001", 1n], ["1,234.5", 12_345_000_000n]] as const) {
    expect(parseXlm(text)).toBe(stroops);
    expect(xlm(stroops)).toBe(text);
  }
  for (const bad of ["", "0", "0.0", "-1", "1e3", "1.12345678", ".5", "0x10", "1 2", "NaN"]) expect(parseXlm(bad), bad).toBeUndefined();
  expect(span(17_280)).toBe("24 hours");
});

test("the vault opens with its password only, and stores no key in the clear", async () => {
  const v = await Vault.create("correct horse battery");
  await v.save({ sessions: { "0": "feedface" } });
  const stored = [...disk.values()].join();
  for (const secret of [v.secrets.classical, v.secrets.fee, v.secrets.pqSeed!, "feedface", "correct horse"]) expect(stored).not.toContain(secret);

  await expect(Vault.open("correct horse batterY")).rejects.toThrow("Wrong password.");
  await expect(Vault.open("")).rejects.toThrow("Wrong password.");
  const again = await Vault.open("correct horse battery");
  expect(again.secrets).toEqual(v.secrets);
  expect(toHex(again.pq.ref.pk_hash)).toBe(toHex(v.pq.ref.pk_hash));
  await expect(Vault.create("another password")).rejects.toThrow("already holds an account");
}, 20_000);

/** Reads the stored blob with Node's OpenSSL instead of the app's own code. */
test("what is stored is AES-256-GCM under scrypt, with a new nonce for every save", async () => {
  const v = await Vault.create("correct horse battery");
  const blob = () => JSON.parse([...disk.values()][0]!) as Record<"salt" | "iv" | "data", string>;
  const first = blob();
  const { salt, iv, data } = first;
  const bytes = (h: string) => Buffer.from(h, "hex");
  const master = scryptSync("correct horse battery", bytes(salt), 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 });
  const key = Buffer.from(hkdfSync("sha256", master, bytes(salt), "quantaswitch/vault/v1", 32));
  const box = createDecipheriv("aes-256-gcm", key, bytes(iv)).setAuthTag(bytes(data).subarray(-16));
  const plain = Buffer.concat([box.update(bytes(data).subarray(0, -16)), box.final()]).toString();
  expect(JSON.parse(plain)).toEqual(v.secrets);

  await v.save();
  expect(blob().iv).not.toBe(iv);
  expect(blob().data).not.toBe(data);
  for (const field of ["salt", "iv", "data"] as const) {
    const bad = first[field];
    disk.set([...disk.keys()][0]!, JSON.stringify({ ...first, [field]: (bad[0] === "0" ? "1" : "0") + bad.slice(1) }));
    await expect(Vault.open("correct horse battery"), field).rejects.toThrow("Wrong password.");
  }
}, 20_000);

test("a changed vault doesn't open", async () => {
  await Vault.create("correct horse battery");
  const [key, raw] = [...disk.entries()][0]!;
  const s = JSON.parse(raw) as { data: string };
  s.data = (s.data[0] === "0" ? "1" : "0") + s.data.slice(1);
  disk.set(key, JSON.stringify(s));
  await expect(Vault.open("correct horse battery")).rejects.toThrow("Wrong password.");
}, 20_000);

test("a replacement key is saved before use, reused on retry, and current only once on chain", async () => {
  const v = await Vault.create("correct horse battery");
  const old = toHex(v.pq.ref.pk_hash);
  const next = toHex((await v.nextPq()).ref.pk_hash);
  expect(next).not.toBe(old);
  const reopened = await Vault.open("correct horse battery");
  expect(toHex((await reopened.nextPq()).ref.pk_hash)).toBe(next);
  await reopened.promote(old);
  expect(toHex(reopened.pq.ref.pk_hash)).toBe(old);
  await reopened.promote(next);
  expect(toHex(reopened.pq.ref.pk_hash)).toBe(next);
  expect(reopened.secrets.nextPqSeed).toBeUndefined();
}, 20_000);

test("a recovery sheet gives the same key however it is typed, and typos are caught", () => {
  const words = newSheet();
  const root = toHex(sheetKey(words).root);
  expect(sheetKey(words)).toBeInstanceOf(WotsKey);
  expect(toHex(sheetKey(`  ${words.toUpperCase().replaceAll(" ", "\n ")} `).root)).toBe(root);
  expect(() => sheetKey(words.split(" ").slice(1).join(" "))).toThrow("24 valid words");
  expect(() => sheetKey(words.replace(/^\S+/, "stellarr"))).toThrow("24 valid words");
});
