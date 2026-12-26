import { existsSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toHex } from "@quantaswitch/sdk";
import { expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "quanta-"));
vi.stubEnv("QUANTA_HOME", dir);
const { Wallet } = await import("../src/wallet.ts");
const hashOf = (k: { ref: { pk_hash: Uint8Array } }) => toHex(k.ref.pk_hash);

it("never loses a rotated key, even if the outcome of the transaction is unknown", () => {
  const w = Wallet.create("a");
  w.save();
  const before = hashOf(w.pq);
  const next = hashOf(w.nextPq());
  // The transaction's result was lost: a retry must offer the same key.
  expect(hashOf(Wallet.open("a").nextPq())).toBe(next);

  const reopened = Wallet.open("a");
  reopened.promote(before); // the chain still has the old key
  expect(hashOf(reopened.pq)).toBe(before);
  reopened.promote(next); // the chain has the new key
  expect(hashOf(Wallet.open("a").pq)).toBe(next);
  expect(existsSync(join(dir, "a.json.next-pq-seed"))).toBe(false);
  expect(hashOf(reopened.nextPq())).not.toBe(next);
});

it("signs with a break-glass sheet once, and keeps that call until it has landed", () => {
  const signed = { func: "AA==", auth: ["AQ=="], until: 7, pq: "00" };
  const w = Wallet.open("a");
  expect(w.rescue).toBeUndefined();
  w.rescue = signed;
  expect(() => void (w.rescue = { ...signed, func: "another" })).toThrow(/EEXIST/);
  expect(Wallet.open("a").rescue).toEqual(signed);
  expect(statSync(join(dir, "a.json.signed-rescue")).mode & 0o777).toBe(0o600);
  w.rescued();
  expect(Wallet.open("a").rescue).toBeUndefined();
});

it("keeps secrets private and refuses to overwrite or escape its folder", () => {
  expect(statSync(join(dir, "a.json")).mode & 0o777).toBe(0o600);
  expect(() => Wallet.create("a")).toThrow(/already exists/);
  expect(() => Wallet.create("../x")).toThrow(/name/);
});
