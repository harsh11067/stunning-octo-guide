import { ed25519_hasher } from "@noble/curves/ed25519.js";
import { p256_hasher } from "@noble/curves/nist.js";
import { NUMS_DST, NUMS_MESSAGE, P256_DST, P256_MESSAGE, numsPoint, p256Point } from "../packages/sdk/src/nums.ts";

// RFC 9380 §J.5.1 and §J.1.1, msg = "" and "abc".
const ED = "QUUX-V01-CS02-with-edwards25519_XMD:SHA-512_ELL2_RO_";
const P256 = "QUUX-V01-CS02-with-P256_XMD:SHA-256_SSWU_RO_";
const RFC = [
  [ed25519_hasher, ED, "", "3c3da6925a3c3c268448dcabb47ccde5439559d9599646a8260e47b1e4822fc6", "09a6c8561a0b22bef63124c588ce4c62ea83a3c899763af26d795302e115dc21"],
  [ed25519_hasher, ED, "abc", "608040b42285cc0d72cbb3985c6b04c935370c7361f4b7fbdb1ae7f8c1a8ecad", "1a8395b88338f22e435bbd301183e7f20a5f9de643f11882fb237f88268a5531"],
  [p256_hasher, P256, "", "2c15230b26dbc6fc9a37051158c95b79656e17a1a920b11394ca91c44247d3e4", "8a7a74985cc5c776cdfe4b1f19884970453912e9d31528c060be9ab5c43e8415"],
  [p256_hasher, P256, "abc", "0bb8b87485551aa43ed54f009230450b492fead5f1cc91658775dac4a3388a0f", "5c41b3d0731a27a7b14bc0bf0ccded2d8751f83493404c84a88e71ffd424212e"],
] as const;
for (const [hasher, dst, msg, x, y] of RFC) {
  const p = hasher.hashToCurve(new TextEncoder().encode(msg), { DST: dst }).toAffine();
  const hex = (n: bigint) => n.toString(16).padStart(64, "0");
  if (hex(p.x) !== x || hex(p.y) !== y) throw new Error(`RFC 9380 vector failed for "${msg}" with ${dst}`);
}
console.log("RFC 9380 test vectors: ok");
for (const [curve, message, dst, point] of [
  ["Ed25519", NUMS_MESSAGE, NUMS_DST, numsPoint()],
  ["P-256", P256_MESSAGE, P256_DST, p256Point()],
] as const) {
  console.log(`\n${curve}\n  message: ${message}\n  dst:     ${dst}\n  target:  ${Buffer.from(point).toString("hex")}`);
}
