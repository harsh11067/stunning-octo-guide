/**
 * Passkeys through the WebAuthn PRF extension. The authenticator turns a fixed
 * salt into 32 secret bytes that never leave this page. The same passkey always
 * gives the same bytes.
 */
import { fromHex, toHex, utf8 } from "@quantaswitch/sdk";
import { sha256 } from "@noble/hashes/sha2.js";

const SALT = sha256(utf8("quantaswitch/passkey-prf/v1")) as Uint8Array<ArrayBuffer>;
const prf = { prf: { eval: { first: SALT } } } as AuthenticationExtensionsClientInputs;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

const output = (c: PublicKeyCredential) => {
  const r = (c.getClientExtensionResults() as { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } }).prf;
  return { enabled: r?.enabled, first: r?.results?.first && new Uint8Array(r.results.first) };
};

export async function passkeysAvailable(): Promise<boolean> {
  return typeof PublicKeyCredential !== "undefined" && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false));
}

export async function createPasskey(): Promise<{ id: string; secret: Uint8Array }> {
  const c = (await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: "QuantaSwitch" },
      user: { id: random(16), name: "QuantaSwitch testnet", displayName: "QuantaSwitch testnet" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      extensions: prf,
    },
  })) as PublicKeyCredential | null;
  if (!c) throw new Error("No passkey was created.");
  const { enabled, first } = output(c);
  if (!enabled && !first) throw new Error("This passkey can't derive keys (it lacks the PRF extension). Use a password instead.");
  const id = toHex(new Uint8Array(c.rawId));
  // Many authenticators only evaluate the PRF when signing in.
  return { id, secret: first ?? (await usePasskey(id)) };
}

export async function usePasskey(id: string): Promise<Uint8Array> {
  const c = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: "public-key", id: fromHex(id) as Uint8Array<ArrayBuffer> }],
      userVerification: "required",
      extensions: prf,
    },
  })) as PublicKeyCredential | null;
  const first = c && output(c).first;
  if (!first) throw new Error("The passkey gave no key material. Try again, or use a password.");
  return first;
}
