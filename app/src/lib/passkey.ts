/**
 * Passkeys through the WebAuthn PRF extension: on this device, or on a phone
 * that scans a QR code. The authenticator turns a fixed salt into 32 secret
 * bytes that never leave this page. The same passkey always gives the same bytes.
 *
 * Nothing here falls back to a password. A failure ends in a PasskeyError that
 * says how far the request got.
 */
import { fromHex, toHex, utf8 } from "@quantaswitch/sdk";
import { sha256 } from "@noble/hashes/sha2.js";

const SALT = sha256(utf8("quantaswitch/passkey-prf/v1")) as Uint8Array<ArrayBuffer>;
const prf = { prf: { eval: { first: SALT } } } as AuthenticationExtensionsClientInputs;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export type Where = "device" | "phone";
/** What has to be remembered to use a passkey again. None of it is secret. */
export interface PasskeyRef {
  id: string;
  where?: Where;
  transports?: string[];
}
export interface Passkey {
  ref: PasskeyRef;
  secret: Uint8Array;
}
export interface Prompt {
  /** Ends the wait. */
  signal?: AbortSignal;
  onStep?(text: string): void;
  /** How long a person may take, in milliseconds. */
  patience?: number;
}
const PATIENCE: Record<Where, number> = { device: 90_000, phone: 180_000 };

export type PasskeyProblem = "unsupported" | "silent" | "stopped" | "refused" | "no-prf" | "no-output" | "unstable" | "failed";
export class PasskeyError extends Error {
  readonly problem: PasskeyProblem;
  /** What was checked, one finding a line. Holds no secret. */
  readonly report: string[];
  constructor(problem: PasskeyProblem, message: string, report: string[]) {
    super(message);
    this.name = "PasskeyError";
    this.problem = problem;
    this.report = report;
  }
}

// ---- what the browser says it can do ----------------------------------------

type Capabilities = Record<string, boolean | undefined>;
let asked: Promise<Capabilities | undefined> | undefined;
/** Chrome on Windows can take eight seconds to answer this the first time, so nothing waits for it. */
const capabilities = () =>
  (asked ??= (async () => (PublicKeyCredential as unknown as { getClientCapabilities?(): Promise<Capabilities> }).getClientCapabilities?.())().catch(() => undefined));

const supported = () => typeof PublicKeyCredential !== "undefined" && window.isSecureContext;
/** Whether this device itself can check a face, a fingerprint or a PIN. */
export async function passkeysAvailable(): Promise<boolean> {
  if (!supported()) return false;
  void capabilities();
  return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
}

// ---- asking -----------------------------------------------------------------

const wait = <T>(ms: number, value: T) => new Promise<T>((r) => setTimeout(() => r(value), ms));
const yesNo = (v: boolean | undefined) => (v === undefined ? "it doesn't say" : v ? "yes" : "no");
const place = (w: Where) => (w === "phone" ? "your phone" : "this device");

function result(c: PublicKeyCredential): { enabled?: boolean; first?: Uint8Array } {
  const r = (c.getClientExtensionResults() as { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } }).prf;
  return { enabled: r?.enabled, first: r?.results?.first && new Uint8Array(r.results.first) };
}

/** One conversation with an authenticator, and the notes about it. */
class Session {
  readonly #where: Where;
  readonly #prompt: Prompt;
  readonly #notes: string[] = [];

  constructor(where: Where, prompt: Prompt) {
    this.#where = where;
    this.#prompt = prompt;
  }
  note(text: string): void {
    this.#notes.push(text);
  }

  async fail(problem: PasskeyProblem, message: string): Promise<PasskeyError> {
    const caps = supported() ? await Promise.race([capabilities(), wait(500, undefined)]) : undefined;
    return new PasskeyError(problem, message, [
      `Browser: ${navigator.userAgent}`,
      `Page may use passkeys: ${yesNo(supported())}`,
      `Browser supports PRF: ${yesNo(caps?.["extension:prf"])}`,
      `Browser supports passkeys on a phone: ${yesNo(caps?.hybridTransport)}`,
      `This device has a screen lock for passkeys: ${yesNo(caps?.userVerifyingPlatformAuthenticator)}`,
      `Asked: ${place(this.#where)}`,
      ...this.#notes,
      `Result: ${problem}`,
    ]);
  }

  /**
   * The page must get its answer even if the system's window never gives one:
   * Windows was seen to ignore its own time limit.
   */
  async ask(what: string, start: (signal: AbortSignal, timeout: number) => Promise<Credential | null>): Promise<PublicKeyCredential> {
    if (!supported()) throw await this.fail("unsupported", "This page can't use passkeys here. They need https or localhost, and a browser that knows them. Use a password instead.");
    const limit = this.#prompt.patience ?? PATIENCE[this.#where];
    const stop = new AbortController();
    const done = new AbortController();
    const began = performance.now();
    const seconds = () => `after ${((performance.now() - began) / 1000).toFixed(1)} s`;
    let ended: "silent" | "stopped" | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = new Promise<never>((_, reject) => {
      const finish = (why: "silent" | "stopped") => {
        ended ??= why;
        stop.abort();
        reject(new Error(why));
      };
      timer = setTimeout(finish, limit, "silent");
      const cancel = () => finish("stopped");
      if (this.#prompt.signal?.aborted) cancel();
      this.#prompt.signal?.addEventListener("abort", cancel, { once: true, signal: done.signal });
    });
    end.catch(() => undefined);
    try {
      const c = (await Promise.race([start(stop.signal, limit), end])) as PublicKeyCredential | null;
      if (!c) throw new Error("the browser returned nothing");
      this.note(`${what}: answered ${seconds()} by ${c.authenticatorAttachment === "cross-platform" ? "a phone or security key" : c.authenticatorAttachment === "platform" ? "this device" : "an authenticator"}`);
      return c;
    } catch (e) {
      if (ended) {
        this.note(`${what}: no answer ${seconds()}, so there was no PRF result to check`);
        throw ended === "stopped"
          ? await this.fail("stopped", "You stopped waiting for the passkey. Nothing was saved.")
          : await this.fail("silent", this.#where === "phone"
              ? "Your phone didn't answer in time. Check that Bluetooth is on for both devices, scan the code again, or choose another way."
              : "This device never answered the request. Its security window may be hidden behind the browser. Try again, use your phone, or use a password.");
      }
      const error = e as Error;
      this.note(`${what}: ${error.name}, ${seconds()}: ${error.message}`);
      if (error.name === "NotAllowedError") throw await this.fail("refused", "The passkey request was cancelled, refused or timed out. The browser doesn't say which. Try again or choose another way.");
      if (error.name === "SecurityError") throw await this.fail("unsupported", `Passkeys don't work at the address ${location.hostname}. Open the app at http://localhost with the same port.`);
      throw await this.fail("failed", `The passkey failed: ${error.name}. ${error.message}`);
    } finally {
      clearTimeout(timer);
      done.abort();
    }
  }

  use(ref: PasskeyRef, what: string): Promise<PublicKeyCredential> {
    const transports = ref.transports as AuthenticatorTransport[] | undefined;
    return this.ask(what, (signal, timeout) =>
      navigator.credentials.get({
        signal,
        publicKey: {
          challenge: random(32),
          timeout,
          allowCredentials: [{ type: "public-key", id: fromHex(ref.id) as Uint8Array<ArrayBuffer>, ...(transports?.length ? { transports } : {}) }],
          userVerification: "required",
          extensions: prf,
          hints: [ref.where === "phone" ? "hybrid" : "client-device"],
        } as PublicKeyCredentialRequestOptions,
      }),
    );
  }

  say(text: string): void {
    this.#prompt.onStep?.(text);
  }
}

const ACTION: Record<Where, string> = {
  device: "Answer this device's own window with your face, fingerprint or PIN",
  phone: "Scan the QR code with your phone's camera, then use your face or fingerprint there",
};

/** Makes a passkey, then uses it once: only that proves that it will open the vault again. */
export async function createPasskey(where: Where, prompt: Prompt = {}): Promise<Passkey> {
  const s = new Session(where, prompt);
  s.say(`Step 1 of 2, create the passkey. ${ACTION[where]}`);
  const made = await s.ask("Create", (signal, timeout) =>
    navigator.credentials.create({
      signal,
      publicKey: {
        challenge: random(32),
        timeout,
        rp: { name: "QuantaSwitch" },
        user: { id: random(16), name: "QuantaSwitch testnet", displayName: "QuantaSwitch testnet" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: where === "phone" ? "cross-platform" : "platform", residentKey: "required", requireResidentKey: true, userVerification: "required" },
        extensions: prf,
        hints: [where === "phone" ? "hybrid" : "client-device"],
      } as PublicKeyCredentialCreationOptions,
    }),
  );
  const transports = (made.response as AuthenticatorAttestationResponse).getTransports?.();
  const ref: PasskeyRef = { id: toHex(new Uint8Array(made.rawId)), where, ...(transports?.length ? { transports } : {}) };
  try {
    const { enabled, first } = result(made);
    s.note(`Passkey reports PRF: ${yesNo(enabled)}. Key material at creation: ${first ? "yes" : "no"}`);
    if (enabled === false || (enabled === undefined && !first))
      throw await s.fail("no-prf", `The passkey was created, but ${where === "phone" ? "your phone" : "this device"} can't derive keys from it (no PRF support). Choose another way.`);
    s.say(`Step 2 of 2, use it once to check that it opens your account. ${ACTION[where]}`);
    const again = result(await s.use(ref, "Use")).first;
    s.note(`Key material when used: ${again ? "yes" : "no"}`);
    if (!again) throw await s.fail("no-output", "The passkey was created, but gave no key material when used. Choose another way.");
    if (first && toHex(first) !== toHex(again)) throw await s.fail("unstable", "This passkey gave two different keys, so it could lock you out. Nothing was saved. Choose another way.");
    return { ref, secret: again };
  } catch (e) {
    // The passkey protects nothing. Where the browser can, it takes it off the list.
    void (PublicKeyCredential as unknown as { signalUnknownCredential?(o: object): Promise<void> })
      .signalUnknownCredential?.({ rpId: location.hostname, credentialId: btoa(String.fromCharCode(...new Uint8Array(made.rawId))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "") })
      .catch(() => undefined);
    throw e;
  }
}

export async function usePasskey(ref: PasskeyRef, prompt: Prompt = {}): Promise<Uint8Array> {
  const where = ref.where ?? "device";
  const s = new Session(where, prompt);
  s.say(ACTION[where]);
  const { first } = result(await s.use(ref, "Use"));
  s.note(`Key material when used: ${first ? "yes" : "no"}`);
  if (!first) throw await s.fail("no-output", "The passkey answered, but gave no key material. Try again.");
  return first;
}
