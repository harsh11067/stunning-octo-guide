/**
 * Guardian recovery across browsers. All guardians have to sign the same call,
 * so it travels between them as text: whoever starts it makes a request code,
 * each guardian adds a signature, and anyone can send the result.
 */
import { type AuthorizedCall, type Guardians, authorizer, executableOf, explain, readAccounts, specs, toHex } from "@quantaswitch/sdk";
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
import { adminSigner } from "./account.ts";
import { DAY, d } from "./config.ts";
import { reader, server, visitorClient } from "./net.ts";
import { get, log, set, setMeta } from "./store.ts";
import { Vault } from "./vault.ts";

export const KINDS = {
  recovery_initiate: "Give this account a new ML-DSA key",
  guardian_panic: "Lock Ed25519 out of this account for good",
} as const;
export type Kind = keyof typeof KINDS;

export interface Request {
  kind: Kind;
  account: string;
  call: AuthorizedCall;
  /** Hash of the key that takes over, for a recovery. */
  newKey?: string;
  guardians: { id: string; signed: boolean }[];
}

const PREFIX = "qs-request-1.";
const b64url = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export const encode = ({ func, auth }: AuthorizedCall): string =>
  PREFIX + b64url(new TextEncoder().encode(JSON.stringify([func.toXdr("base64"), ...auth.map((e) => e.toXdr("base64"))])));

const credentials = (e: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials => {
  const c = e.credentials;
  if (c.type === "sorobanCredentialsAddress") return c.address;
  if (c.type === "sorobanCredentialsAddressV2") return c.addressV2;
  throw new Error("This request holds a kind of signature the page doesn't know.");
};

/**
 * Reads a request that came from someone else. It is refused unless every part
 * of it authorizes the one call that is shown to the reader.
 */
export function decode(text: string): Request {
  const code = text.replace(/\s+/g, "");
  let parts: string[];
  let call: AuthorizedCall;
  try {
    if (!code.startsWith(PREFIX)) throw new Error("no prefix");
    parts = JSON.parse(new TextDecoder().decode(fromB64url(code.slice(PREFIX.length)))) as string[];
    call = { func: xdr.HostFunction.fromXdr(parts[0]!, "base64"), auth: parts.slice(1).map((p) => xdr.SorobanAuthorizationEntry.fromXdr(p, "base64")) };
  } catch {
    throw new Error("That is not a complete request code. Copy all of it, from the first letter to the last.");
  }
  const { func } = call;
  if (func.type !== "hostFunctionTypeInvokeContract") throw new Error("This code doesn't ask for a recovery.");
  const { contractAddress, functionName, args } = func.invokeContract;
  const account = Address.fromScAddress(contractAddress).toString();
  const kind = String(functionName) as Kind;
  if (!Object.hasOwn(KINDS, kind)) throw new Error("This code doesn't ask for a recovery.");
  // A new recovery sheet is a second key to the account. This app never asks for
  // one, so whoever added it did it behind the owner's back.
  if (kind === "recovery_initiate" && args[1]?.type !== "scvVoid") throw new Error("This code also installs a new recovery sheet, which could belong to someone else. Don't sign it.");
  const wanted = args.map((a) => a.toXdr("base64")).join();
  const guardians = call.auth.map((e) => {
    const [first, ...more] = explain(e);
    const f = e.rootInvocation.function;
    const same = f.type === "sorobanAuthorizedFunctionTypeContractFn" && f.contractFn.args.map((a) => a.toXdr("base64")).join() === wanted;
    if (!first || more.length > 0 || first.contract !== account || first.fn !== kind || !same) throw new Error("This code asks guardians to sign something other than a recovery. Don't sign it.");
    return { id: authorizer(e) ?? "", signed: credentials(e).signature.type !== "scvVoid" };
  });
  if (guardians.length === 0 || new Set(guardians.map((g) => g.id)).size !== guardians.length) throw new Error("This code names no guardians, or one of them twice.");
  const [first] = explain(call.auth[0]!);
  const newKey = kind === "recovery_initiate" ? toHex((first!.args[0] as { pk_hash: Uint8Array }).pk_hash) : undefined;
  return { kind, account, call, newKey, guardians };
}

/** Takes over the signatures that `b` has and `a` lacks. */
export function merge(a: Request, b: Request): Request {
  if (a.call.func.toXdr("base64") !== b.call.func.toXdr("base64")) throw new Error("That code belongs to a different request.");
  const theirs = new Map(b.call.auth.map((e, i) => [b.guardians[i]!, e]));
  const auth = a.call.auth.map((e, i) => {
    const mine = a.guardians[i]!;
    if (mine.signed) return e;
    for (const [g, other] of theirs) if (g.id === mine.id && g.signed) return other;
    return e;
  });
  return decode(encode({ func: a.call.func, auth }));
}

export interface Lookup {
  id: string;
  phase: number;
  lockdown: string;
  guardians: Guardians;
  /** Guardians with a G address, which sign with Ed25519. */
  classical: string[];
  recovery?: { newPkHash: string; executeAfter: number };
  ledger: number;
}
export async function lookUp(id: string): Promise<Lookup> {
  if (!StrKey.isValidContract(id)) throw new Error("Enter the account's C address. It is 56 characters long.");
  if ((await executableOf(server, id)) !== d.wasm.account) throw new Error("There is no QuantaSwitch account at this address on testnet.");
  const acct = reader.account(id);
  const [[state], guardians, lockdown, { sequence }] = await Promise.all([
    readAccounts(server, [id]),
    acct.view<Guardians | undefined>("guardians"),
    acct.view<{ tag: string }>("lockdown"),
    server.getLatestLedger(),
  ]);
  if (!state) throw new Error("The account can't be read right now. Try again.");
  const g = guardians ?? { members: [], threshold: 0, delay_ledgers: 0 };
  return { id, phase: state.phase, lockdown: lockdown.tag, guardians: g, classical: g.members.filter((m) => m.startsWith("G")), recovery: state.recovery, ledger: sequence };
}

/** Prepares the call that all `approvers` have to sign. */
async function request(id: string, fn: Kind, args: object): Promise<Request> {
  const { func, auth } = await reader.prepare(id, fn, specs.account.funcArgsToScVals(fn, args));
  return decode(encode({ func, auth }));
}
/** Makes a new key in this browser and asks the guardians to install it. */
export async function askForRecovery(id: string, approvers: string[], password: string): Promise<Request> {
  const { meta } = get();
  let { vault } = get();
  if (meta.account) throw new Error("This browser already holds an account. Recover the other one in a different browser or a private window.");
  if (!vault) {
    vault = await Vault.create(password);
    set({ vault });
  }
  const r = await request(id, "recovery_initiate", { new_pq: vault.pq.ref, new_breakglass_root: undefined, pop: reader.account(id).prove(vault.pq), approvers });
  setMeta({ recovering: { account: id, code: encode(r.call) } });
  return r;
}
export const askForPanic = (id: string, approvers: string[]): Promise<Request> => request(id, "guardian_panic", { approvers });

/** Adds this browser's account as a guardian. The signature lasts for a day. */
export async function approve(r: Request): Promise<Request> {
  const me = get().meta.account;
  const i = r.guardians.findIndex((g) => g.id === me);
  if (i < 0) throw new Error("The account in this browser isn't one of the guardians asked to sign.");
  const { sequence } = await server.getLatestLedger();
  const auth = [...r.call.auth];
  auth[i] = await reader.signEntry(auth[i]!, adminSigner(), sequence + DAY);
  log({ text: `Signed as a guardian: ${KINDS[r.kind].toLowerCase()} (${r.account.slice(0, 5)}…)` });
  return decode(encode({ func: r.call.func, auth }));
}

export async function send(r: Request): Promise<string> {
  const { qs } = await visitorClient();
  return (await qs.submitter.submit(r.call)).hash;
}
/** Permissionless once the waiting period is over. */
export async function finish(id: string): Promise<string> {
  const { qs } = await visitorClient();
  const { hash } = await qs.account(id).recoveryExecute();
  await adopt();
  return hash;
}
/** Makes the recovered account this browser's own, once the chain has its key. */
export async function adopt(): Promise<boolean> {
  const { meta, vault } = get();
  if (!meta.recovering || !vault) return false;
  const [state] = await readAccounts(server, [meta.recovering.account]);
  if (state?.pqHash !== toHex(vault.pq.ref.pk_hash)) return false;
  setMeta({ account: state.id, stage: 4, recovering: undefined });
  return true;
}
