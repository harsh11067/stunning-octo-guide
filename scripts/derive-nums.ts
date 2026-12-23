import { ed25519_hasher } from "@noble/curves/ed25519.js";
import { NUMS_DST, NUMS_MESSAGE, numsPoint } from "./nums.ts";

// RFC 9380 §J.5.1, edwards25519_XMD:SHA-512_ELL2_RO_, msg = "" and "abc".
const RFC_DST = "QUUX-V01-CS02-with-edwards25519_XMD:SHA-512_ELL2_RO_";
const RFC = [
  ["", "3c3da6925a3c3c268448dcabb47ccde5439559d9599646a8260e47b1e4822fc6", "09a6c8561a0b22bef63124c588ce4c62ea83a3c899763af26d795302e115dc21"],
  ["abc", "608040b42285cc0d72cbb3985c6b04c935370c7361f4b7fbdb1ae7f8c1a8ecad", "1a8395b88338f22e435bbd301183e7f20a5f9de643f11882fb237f88268a5531"],
] as const;
for (const [msg, x, y] of RFC) {
  const p = ed25519_hasher.hashToCurve(new TextEncoder().encode(msg), { DST: RFC_DST }).toAffine();
  const hex = (n: bigint) => n.toString(16).padStart(64, "0");
  if (hex(p.x) !== x || hex(p.y) !== y) throw new Error(`RFC 9380 vector failed for "${msg}"`);
}
console.log("RFC 9380 test vectors: ok");
console.log("message:", NUMS_MESSAGE);
console.log("dst:    ", NUMS_DST);
console.log("target: ", Buffer.from(numsPoint()).toString("hex"));
