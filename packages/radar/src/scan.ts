import { type AccountState, PHASES, type QuantaSwitch, executableOf, readAccounts, toHex } from "@quantaswitch/sdk";
import { StrKey } from "@stellar/stellar-sdk";
import type { Horizon, HorizonAccount } from "./horizon.ts";

export type Decoded =
  | { kind: "G" | "M"; account: string; publicKey: string }
  | { kind: "C" | "W"; contract: string };

/** Decodes a strkey. An M or W address resolves to the account it wraps. */
export function decodeAddress(address: string): Decoded {
  const a = address.trim();
  if (StrKey.isValidEd25519PublicKey(a))
    return { kind: "G", account: a, publicKey: toHex(StrKey.decodeEd25519PublicKey(a)) };
  if (StrKey.isValidMed25519PublicKey(a)) {
    const pk = StrKey.decodeMed25519PublicKey(a).slice(0, 32);
    return { kind: "M", account: StrKey.encodeEd25519PublicKey(pk), publicKey: toHex(pk) };
  }
  if (StrKey.isValidContract(a)) return { kind: "C", contract: a };
  if (StrKey.isValidMuxedContract(a))
    return { kind: "W", contract: StrKey.encodeContract(StrKey.decodeMuxedContract(a).slice(0, 32)) };
  throw new Error("not a Stellar address (expected G…, M…, C… or W…)");
}

export type Verdict =
  /** Whoever breaks Ed25519 controls the account. */
  | "EXPOSED"
  /** No usable Ed25519 signer. Rare: hash or pre-authorized signers only. */
  | "NO_ED25519_SIGNER"
  /** A quanta-account that still depends on Ed25519 alone. */
  | "NOT_ARMED"
  /** Post-quantum key committed; Ed25519 is limited to its allowance. */
  | "PARTLY_PROTECTED"
  | "PROTECTED"
  | "UNKNOWN_CONTRACT"
  | "NOT_FOUND";

export interface ScanResult {
  address: string;
  kind: Decoded["kind"];
  verdict: Verdict;
  reasons: string[];
  /** For G/M: the raw public key, which the address itself reveals. */
  public_key?: string;
  classic?: {
    signers: { key: string; type: string; weight: number }[];
    balances: { asset: string; amount: string }[];
    last_active: string | null;
  };
  quanta?: AccountState & { phase_name: string; effective_lockdown: string; at_risk: { token: string; now: string }[] };
}

/** Weight that forged Ed25519 signatures could add up to. */
export function classicVerdict(a: HorizonAccount): { verdict: Verdict; reasons: string[] } {
  const ed = a.signers.filter((s) => s.type === "ed25519_public_key" && s.weight > 0);
  // Signed payloads also rest on an Ed25519 key, but only for one payload each.
  const reach = ed.reduce((n, s) => n + s.weight, 0);
  const need = Math.max(a.thresholds.med_threshold, 1);
  if (reach >= need)
    return {
      verdict: "EXPOSED",
      reasons: [
        `Ed25519 signers have weight ${reach} and a payment needs ${need}.`,
        "A G-address is its public key, so an attacker needs nothing but the address.",
      ],
    };
  return {
    verdict: "NO_ED25519_SIGNER",
    reasons: [`Ed25519 signers only have weight ${reach} of the ${need} a payment needs. Other signer types must be reviewed by hand.`],
  };
}

export function quantaVerdict(phase: number, lockdown: string): { verdict: Verdict; reasons: string[] } {
  if (phase === 3) return { verdict: "PROTECTED", reasons: ["The Ed25519 key was deleted. Only ML-DSA controls the account."] };
  if (phase > 0 && lockdown !== "None")
    return { verdict: "PROTECTED", reasons: [`In lockdown (${lockdown}): Ed25519 signatures are refused.`] };
  if (phase === 2) return { verdict: "PROTECTED", reasons: ["Hybrid: spending needs both Ed25519 and ML-DSA."] };
  if (phase === 1)
    return { verdict: "PARTLY_PROTECTED", reasons: ["Armed: a forged Ed25519 key can spend up to the allowance, but can't take the account over."] };
  return { verdict: "NOT_ARMED", reasons: ["No post-quantum key is committed yet. Ed25519 alone controls everything."] };
}

export async function scan(address: string, o: { horizon: Horizon; qs: QuantaSwitch; accountWasm: string }): Promise<ScanResult> {
  const d = decodeAddress(address);
  if ("account" in d) {
    const a = await o.horizon.account(d.account);
    const base = { address, kind: d.kind, public_key: d.publicKey };
    if (!a) return { ...base, verdict: "NOT_FOUND", reasons: ["This account doesn't exist on this network."] };
    return {
      ...base,
      ...classicVerdict(a),
      classic: {
        signers: a.signers,
        balances: a.balances.map((b) => ({
          asset: b.asset_type === "native" ? "XLM" : b.asset_code ? `${b.asset_code}:${b.asset_issuer}` : `pool:${b.liquidity_pool_id}`,
          amount: b.balance,
        })),
        last_active: a.last_modified_time,
      },
    };
  }

  const base = { address, kind: d.kind };
  const wasm = await executableOf(o.qs.server, d.contract);
  if (wasm === undefined) return { ...base, verdict: "NOT_FOUND", reasons: ["No live contract has this address."] };
  // Compare the code hash: any contract could claim to be a quanta-account.
  const [state] = wasm === o.accountWasm ? await readAccounts(o.qs.server, [d.contract]) : [];
  if (!state)
    return { ...base, verdict: "UNKNOWN_CONTRACT", reasons: ["Not a QuantaSwitch account. Its rules must be read from its own code."] };
  const acct = o.qs.account(d.contract);
  const [lockdown, risk] = await Promise.all([
    acct.view<{ tag: string }>("lockdown"),
    acct.view<{ token: string; now: bigint }[]>("quantum_at_risk"),
  ]);
  return {
    ...base,
    ...quantaVerdict(state.phase, lockdown.tag),
    quanta: {
      ...state,
      phase_name: PHASES[state.phase]!,
      effective_lockdown: lockdown.tag,
      at_risk: risk.map((r) => ({ token: r.token, now: `${r.now}` })),
    },
  };
}
