/** The break-glass sheet: 24 words that hold a one-time, hash-based key. */
import { WotsKey } from "@quantaswitch/sdk";
import { generateMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export const newSheet = (): string => generateMnemonic(wordlist, 256);

export function sheetKey(phrase: string): WotsKey {
  const clean = phrase.trim().toLowerCase().replace(/\s+/g, " ");
  if (clean.split(" ").length !== 24 || !validateMnemonic(clean, wordlist)) throw new Error("Those are not 24 valid words. Check the spelling and the order.");
  return WotsKey.fromSeed(mnemonicToEntropy(clean, wordlist));
}
