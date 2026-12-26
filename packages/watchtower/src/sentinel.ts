/**
 * The Sentinel watches v2 accounts, whose stolen money leaves slowly enough
 * for somebody to notice. It tells the owner about everything that is waiting,
 * and does the three things that can't hurt them:
 *
 *   freeze   only as a helper the owner appointed, for one day, once a week
 *   sweep    only as such a helper, and only to the owner's own haven. In a
 *            dispute, or when a theft is about to go through and the owner
 *            still hasn't said a word
 *   pin      what anyone may do when a release breaks the owner's own rules
 *   trap     opens a planted key after somebody has used it, which freezes the
 *            account. Needs the secret that the owner left here, and that can
 *            do nothing else
 *
 * Its rules are fixed and simple, and each action names the rule behind it.
 */
import { CAN, type Change, type PendingChange, type QueuedPayment, type RescueConfig, type ScheduledRelease, TIERS, type When, objections, reached, toHex, tripwireTag } from "@quantaswitch/sdk";
import { type Retry, act } from "./act.ts";
import type { Alert, Store } from "./types.ts";

export interface VaultState {
  id: string;
  config: RescueConfig;
  queue: QueuedPayment[];
  pending: PendingChange[];
  recovery?: { newPkHash: string; ready: When };
  /** Balances of the tokens in the queue. */
  balances: Record<string, bigint>;
  /** What the followed ring is about to run, and how many of the owner's auditors approved it. */
  release?: { next: ScheduledRelease; approvals: number };
  liveUntil: number;
  /** Version 3. Addresses in the queue that the account has paid before. */
  known?: string[];
  /** Pays unknown addresses only on the word of more than the Ed25519 key. */
  knownOnly?: boolean;
  mandates?: { id: number; used: boolean; keyHash: Uint8Array; tag: Uint8Array }[];
  /** When the account's own breaker lets go again. */
  breaker?: When;
}

export interface VaultChain {
  now(): Promise<{ secs: bigint; ledger: number }>;
  vaults(ids: string[]): Promise<VaultState[]>;
  /** This Sentinel's address, as owners list it among their helpers. */
  readonly helper: string;
  /** Each returns the transaction hash. */
  freeze(account: string): Promise<string>;
  sweep(account: string, tokens: string[]): Promise<string>;
  pin(account: string): Promise<string>;
  /** Opens a trap: see `trip_wire` of the account. */
  trap(account: string, mandate: number, secret: Uint8Array): Promise<string>;
  extendTtl(account: string): Promise<string>;
}

export interface Finding {
  /** Stable, so each finding is reported once. */
  key: string;
  severity: Alert["severity"];
  text: string;
  action?: Action;
  /** For `trap`. */
  trap?: { mandate: number; secret: Uint8Array };
}
type Action = "freeze" | "pin" | "sweep" | "trap";

/** More payments than this waiting for strangers is a burst. */
const BURST = 4;

const DESCRIBE: Record<Change["tag"], string> = {
  Haven: "send rescued money to another haven",
  Trust: "trust a new address",
  Untrust: "stop trusting an address",
  Guardians: "replace the guardians",
  Budget: "raise the instant budget",
  Canaries: "watch other canaries",
  Sunset: "let the Ed25519 key live longer",
  OwnerKey: "replace the owner's key",
  BreakGlass: "replace the break-glass sheet",
  Helpers: "change the helpers",
  ReleasePolicy: "accept more releases",
  Follow: "follow a release ring",
  UnpinTo: "run other code",
  TwoKeys: "let one key alone send money to unknown addresses",
  Shield: "loosen or replace the shield",
  Mandate: "give an agent a key",
};
/** Changes that decide who ends up with the money. */
const GRAVE: Change["tag"][] = ["Haven", "OwnerKey", "Guardians", "BreakGlass", "UnpinTo", "TwoKeys", "Shield"];

/**
 * Everything worth saying about an account, worst rule first. Pure. `lumens` is
 * the address of XLM, and `secrets` belong to the keys that are traps.
 */
export function judge(v: VaultState, now: { secs: bigint; ledger: number }, lumens?: string, secrets: Uint8Array[] = []): Finding[] {
  const out: Finding[] = [];
  const name = (token: string) => (token === lumens ? "XLM" : token);
  // Other tokens may count in other decimals.
  const money = (token: string, n: bigint) => (token === lumens ? `${n / 10_000_000n}${`.${(n % 10_000_000n).toString().padStart(7, "0")}`.replace(/\.?0+$/, "")} XLM` : `${n} units of ${token}`);
  const at = (w: When) => new Date(Number(w.secs) * 1_000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const { config: c } = v;
  const contested = !reached(c.contested_until, now);
  const known = (to: string) => to === c.haven || c.trusted.includes(to) || !!v.known?.includes(to);
  /** It can't leave: a second key would have to agree first. */
  const held = (q: QueuedPayment) => (c.two_keys || (!!v.knownOnly && q.tier <= 1)) && !q.confirmed && !known(q.to);
  const strangers = v.queue.filter((q) => !known(q.to) && !held(q));

  for (const m of v.mandates ?? []) {
    if (!m.used) continue;
    const secret = secrets.find((s) => toHex(tripwireTag(v.id, m.keyHash, s)) === toHex(m.tag));
    if (secret)
      out.push({ key: `trap:${v.id}:${m.id}`, severity: "critical", text: `Somebody used key ${m.id} of ${v.id}, which was planted as a trap. Whatever place it was in has been broken into.`, action: "trap", trap: { mandate: m.id, secret } });
    else out.push({ key: `agent:${v.id}:${m.id}`, severity: "warning", text: `Agent key ${m.id} of ${v.id} was used for the first time. Revoke it if your agent didn't do that.` });
  }
  if (v.breaker && !reached(v.breaker, now))
    out.push({ key: `breaker:${v.id}:${v.breaker.secs}`, severity: "critical", text: `${v.id} has frozen itself until ${at(v.breaker)}, because a lot left in a short time. Look at its last payments. If they were yours, unfreeze it with the owner's key.` });

  const waiting = new Map<string, bigint>();
  for (const q of strangers) if (q.tier <= 1) waiting.set(q.token, (waiting.get(q.token) ?? 0n) + q.amount);
  for (const [token, sum] of waiting) {
    const has = v.balances[token] ?? 0n;
    if (has === 0n || sum * 2n <= has) continue;
    const drain = `The Ed25519 key of ${v.id} is moving over half of its ${name(token)} to addresses it doesn't know`;
    const last = strangers.at(-1)!.id;
    out.push({ key: `drain:${v.id}:${token}:${last}`, severity: "critical", text: `${drain}.`, action: "freeze" });
    // A freeze only buys a day, once a week. An owner may sleep longer.
    const hot = strangers.filter((q) => q.tier <= 1 && q.token === token).map((q) => q.ready);
    const leaves = hot.reduce((a, b) => (b.secs < a.secs ? b : a));
    if (leaves.secs - now.secs <= c.day_secs)
      out.push({ key: `rescue:${v.id}:${token}:${last}`, severity: "critical", text: `${drain}, it leaves at ${at(leaves)}, and nobody has called it off.`, action: "sweep" });
  }
  if (strangers.length > BURST)
    out.push({ key: `burst:${v.id}:${strangers.at(-1)!.id}`, severity: "critical", text: `${v.id} has ${strangers.length} payments to unknown addresses waiting.`, action: "freeze" });
  if (strangers.length > 0 && v.pending.some((p) => p.change.tag === "Haven"))
    out.push({ key: `escape:${v.id}`, severity: "critical", text: `${v.id} is changing its haven while money is waiting to leave.`, action: "freeze" });

  for (const q of v.queue) {
    if (held(q)) {
      out.push({ key: `queued:${v.id}:${q.id}`, severity: "critical", text: `${v.id}: a payment of ${money(q.token, q.amount)} to ${q.to} waits for a second key. Started by: ${TIERS[q.tier]}. It can't leave without one. Confirm item ${q.id} with another key, or cancel it if this wasn't you.` });
      continue;
    }
    if (q.kind.tag === "Execute") {
      out.push({ key: `queued:${v.id}:${q.id}`, severity: "critical", text: `${v.id}: calls to other contracts, which may cost up to ${money(q.token, q.amount)}, run at ${at(q.ready)}. Started by: ${TIERS[q.tier]}. Cancel item ${q.id} if this wasn't you.` });
      continue;
    }
    const customer = q.kind.tag === "TransferId" ? ` (customer number ${q.kind.values[0]})` : "";
    out.push({
      key: `queued:${v.id}:${q.id}`,
      severity: known(q.to) && !customer ? "warning" : "critical",
      text: `${v.id}: a payment of ${money(q.token, q.amount)} to ${q.to}${customer} leaves at ${at(q.ready)}. Started by: ${TIERS[q.tier]}. Cancel item ${q.id} if this wasn't you.${q.tier <= 1 && !known(q.to) ? " If it was, start it with your ML-DSA key instead, so that nobody takes it for a theft." : ""}`,
    });
  }
  for (const p of v.pending)
    out.push({
      key: `pending:${v.id}:${p.id}`,
      severity: GRAVE.includes(p.change.tag) ? "critical" : "warning",
      text: `${v.id} will ${DESCRIBE[p.change.tag]} at ${at(p.ready)}. Started by: ${TIERS[p.tier]}. Cancel item ${p.id} if this wasn't you.`,
    });
  if (v.recovery)
    out.push({
      key: `recovery:${v.id}:${v.recovery.newPkHash}:${v.recovery.ready.secs}`,
      severity: "critical",
      text: `Recovery started on ${v.id}. Veto before ${at(v.recovery.ready)} if this wasn't you.`,
    });
  if (contested)
    out.push({ key: `contested:${v.id}:${c.contested_until.secs}`, severity: "critical", text: `${v.id} is contested: its owner's key and its guardians disagree. Money can only go to the haven.`, action: "sweep" });
  else if (!reached(c.freeze.until, now))
    out.push({ key: `frozen:${v.id}:${c.freeze.until.secs}`, severity: "warning", text: `${v.id} is frozen until ${at(c.freeze.until)}.` });

  if (v.release) {
    const { next, approvals } = v.release;
    const why = objections(c.release_policy, next, approvals);
    out.push(
      why.length > 0
        ? { key: `refuse:${v.id}:${next.id}`, severity: "critical", text: `${v.id} refuses release ${next.meta.version}: ${why.join("; ")}. It stays on the code it runs.`, action: "pin" }
        : { key: `release:${v.id}:${next.id}`, severity: "warning", text: `${v.id} will run release ${next.meta.version} from ${at(next.activates)}. Pin the account to stay on today's code.` },
    );
  }
  return out;
}

export interface SentinelOptions extends Retry {
  ttlThreshold: number;
  /** The address of XLM, so that alerts can name it. */
  lumens?: string;
  /** Secrets of planted keys, by account. */
  traps?: Record<string, Uint8Array[]>;
}

export class Sentinel {
  readonly #chain: VaultChain;
  readonly #store: Store;
  readonly #o: SentinelOptions;
  /** Actions that failed are left alone for a while. */
  readonly #resting = new Map<string, number>();

  constructor(chain: VaultChain, store: Store, options: Partial<SentinelOptions> = {}) {
    this.#chain = chain;
    this.#store = store;
    this.#o = { retries: 3, retryDelayMs: 2_000, ttlThreshold: 20 * 17_280, ...options };
  }

  async reconcile(): Promise<void> {
    const ids = this.#store.vaults();
    if (ids.length === 0) return;
    const now = await this.#chain.now();
    for (const v of await this.#chain.vaults(ids)) {
      const findings = judge(v, now, this.#o.lumens, this.#o.traps?.[v.id]);
      for (const { key, severity, text } of findings) this.#store.queueAlert({ key, account: v.id, severity, text });
      for (const kind of ["trap", "freeze", "sweep", "pin"] as const) {
        const reason = findings.find((f) => f.action === kind);
        if (reason) await this.#do(kind, v, reason, now);
      }
      if (v.liveUntil - now.ledger < this.#o.ttlThreshold) await act(this.#store, this.#o, v.id, "extend", () => this.#chain.extendTtl(v.id));
    }
  }

  async #do(kind: Action, v: VaultState, reason: Finding, now: { secs: bigint; ledger: number }): Promise<void> {
    const may = v.config.helpers.find((h) => h.who === this.#chain.helper)?.can ?? 0;
    if (kind === "freeze" && (!(may & CAN.freeze) || !reached(v.config.freeze.until, now) || !reached(v.config.contested_until, now))) return;
    const tokens = Object.keys(v.balances).filter((t) => v.balances[t]! > 0n);
    if (kind === "sweep" && (!(may & CAN.sweep) || !v.config.haven || tokens.length === 0)) return;
    const slot = `${kind}:${v.id}`;
    if ((this.#resting.get(slot) ?? 0) > Date.now()) return;
    const run = { trap: () => this.#chain.trap(v.id, reason.trap!.mandate, reason.trap!.secret), freeze: () => this.#chain.freeze(v.id), sweep: () => this.#chain.sweep(v.id, tokens), pin: () => this.#chain.pin(v.id) }[kind];
    const done = await act(this.#store, this.#o, v.id, kind, run, reason.key);
    // A thief who stepped on a trap has to wait a quarter of an hour. Win that race.
    if (!done) this.#resting.set(slot, Date.now() + (kind === "trap" ? 20_000 : 10 * 60_000));
    else
      this.#store.queueAlert({
        key: `did:${kind}:${reason.key}`,
        account: v.id,
        severity: "critical",
        text: `Sentinel: ${{ trap: `froze ${v.id} and ended all its hot keys`, freeze: `froze ${v.id}`, sweep: `moved the money of ${v.id} to its haven`, pin: `pinned ${v.id}` }[kind]}. Reason: ${reason.text}`,
      });
  }
}
