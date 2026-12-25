import { afterEach, describe, expect, it, vi } from "vitest";
import { createPasskey, usePasskey } from "../src/lib/passkey.ts";

const bytes = (n: number) => new Uint8Array(32).fill(n).buffer;
const answer = (prf?: object) => ({
  rawId: new Uint8Array([1, 2, 3]).buffer,
  authenticatorAttachment: "platform",
  response: { getTransports: () => ["internal"] },
  getClientExtensionResults: () => ({ prf }),
});
type Ask = (o: { signal: AbortSignal; publicKey: Record<string, any> }) => Promise<unknown>;
function browser(create: Ask, get: Ask) {
  const signalUnknownCredential = vi.fn(async () => undefined);
  vi.stubGlobal("window", { isSecureContext: true });
  vi.stubGlobal("location", { hostname: "localhost" });
  vi.stubGlobal("PublicKeyCredential", { signalUnknownCredential });
  vi.stubGlobal("navigator", { userAgent: "test", credentials: { create: vi.fn(create), get: vi.fn(get) } });
  return { signalUnknownCredential, create: navigator.credentials.create as ReturnType<typeof vi.fn>, get: navigator.credentials.get as ReturnType<typeof vi.fn> };
}
const never = () => new Promise<never>(() => undefined);
const ok = (n: number) => async () => answer({ results: { first: bytes(n) } });
afterEach(() => vi.unstubAllGlobals());

describe("creating a passkey", () => {
  it("asks for PRF, then uses the passkey once and keeps that key", async () => {
    const b = browser(async () => answer({ enabled: true }), ok(7));
    const p = await createPasskey("phone");
    expect(p).toEqual({ ref: { id: "010203", where: "phone", transports: ["internal"] }, secret: new Uint8Array(32).fill(7) });
    const asked = b.create.mock.calls[0]![0].publicKey;
    expect(asked.extensions.prf.eval.first).toHaveLength(32);
    expect(asked).toMatchObject({ hints: ["hybrid"], authenticatorSelection: { authenticatorAttachment: "cross-platform", userVerification: "required" } });
    expect(b.get.mock.calls[0]![0].publicKey.extensions).toEqual(asked.extensions);
  });
  it("gives up by itself when the system never answers, even to the abort", async () => {
    browser(never, never);
    await expect(createPasskey("device", { patience: 20 })).rejects.toMatchObject({ problem: "silent", report: expect.arrayContaining([expect.stringMatching(/^Create: no answer/)]) });
  });
  it("stops when told to, also before it starts", async () => {
    browser(never, never);
    const c = new AbortController();
    const p = createPasskey("device", { signal: c.signal });
    c.abort();
    await expect(p).rejects.toMatchObject({ problem: "stopped" });
    await expect(createPasskey("device", { signal: c.signal })).rejects.toMatchObject({ problem: "stopped" });
  });
  it.each([
    ["no-prf", answer({ enabled: false }), ok(1)],
    ["no-prf", answer(), ok(1)],
    ["no-output", answer({ enabled: true }), async () => answer({})],
    ["unstable", answer({ enabled: true, results: { first: bytes(1) } }), ok(2)],
  ])("refuses with %s and takes the useless passkey off the list", async (problem, made, get) => {
    const b = browser(async () => made, get);
    await expect(createPasskey("device")).rejects.toMatchObject({ problem });
    expect(b.signalUnknownCredential).toHaveBeenCalledWith({ rpId: "localhost", credentialId: "AQID" });
  });
  it("keeps the browser's own error in the report", async () => {
    browser(async () => Promise.reject(new DOMException("denied", "NotAllowedError")), never);
    await expect(createPasskey("device")).rejects.toMatchObject({ problem: "refused", report: expect.arrayContaining([expect.stringContaining("NotAllowedError")]) });
  });
});

it("a passkey saved by an older version still opens", async () => {
  const b = browser(never, ok(9));
  expect(await usePasskey({ id: "010203" })).toEqual(new Uint8Array(32).fill(9));
  expect(b.get.mock.calls[0]![0].publicKey.allowCredentials[0]).not.toHaveProperty("transports");
});
