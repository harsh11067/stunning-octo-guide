/**
 * Freighter, the browser wallet that is now called Varial. The page asks it for
 * an address, the network and signatures. Its keys never reach this page.
 */
import type { TxSigner } from "@quantaswitch/sdk";
import type * as FreighterApi from "@stellar/freighter-api";
import { type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";

export type WalletApi = Pick<typeof FreighterApi, "isConnected" | "requestAccess" | "getAddress" | "getNetworkDetails" | "signTransaction">;
export type WalletProblem = "missing" | "network" | "rejected" | "locked" | "account" | "silent" | "failed";

export class WalletError extends Error {
  readonly problem: WalletProblem;
  constructor(problem: WalletProblem, message: string) {
    super(message);
    this.name = "WalletError";
    this.problem = problem;
  }
}

/** What the wallet says about itself right now. */
export type WalletView =
  | { state: "ready"; address: string }
  | { state: "network"; network: string }
  /** It gives no address: it's locked, or its active account hasn't given this site permission. It doesn't say which. */
  | { state: "closed" }
  | { state: "missing" };

const REJECTED = -4;
const NETWORKS: Record<string, string> = { PUBLIC: "Mainnet", TESTNET: "Testnet", FUTURENET: "Futurenet" };
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export class Wallet {
  readonly #api: WalletApi;
  readonly #passphrase: string;
  readonly #patience: { quick: number; person: number };

  /** `quick` is how long the wallet may take to answer by itself, `person` how long somebody may take to decide. */
  constructor(api: WalletApi, passphrase: string, patience = { quick: 5_000, person: 300_000 }) {
    this.#api = api;
    this.#passphrase = passphrase;
    this.#patience = patience;
  }

  /** Asks for permission in the wallet's own window. A locked wallet asks for its password there first. */
  async connect(): Promise<string> {
    await this.#ready();
    const address = await this.#access();
    // The network can be switched while the wallet's window is open.
    await this.#ready();
    return address;
  }

  /** Never opens a window. */
  async look(): Promise<WalletView> {
    if (!(await this.#installed())) return { state: "missing" };
    const network = await this.#network();
    if (network.passphrase !== this.#passphrase) return { state: "network", network: network.name };
    const { address } = await this.#answer(this.#api.getAddress());
    return address ? { state: "ready", address } : { state: "closed" };
  }

  /** Signs for `address` only, and only on this app's network. */
  signer(address: string, onAsk?: () => void): TxSigner {
    return {
      address,
      sign: async (tx) => {
        await this.#ready();
        onAsk?.();
        const active = await this.#access(true);
        if (active !== address) throw new WalletError("account", `Your wallet is on ${short(active)}. Switch it back to ${short(address)} and try again.`);
        const r = await this.#answer(this.#api.signTransaction(tx.toXdr(), { networkPassphrase: this.#passphrase, address }), this.#patience.person);
        if (r.error?.code === REJECTED) throw new WalletError("rejected", "You didn't approve this in your wallet, so it wasn't sent.");
        this.#check(r.error);
        return TransactionBuilder.fromXdr(r.signedTxXdr, this.#passphrase) as Transaction;
      },
    };
  }

  async #ready(): Promise<void> {
    if (!(await this.#installed())) throw new WalletError("missing", "No wallet was found in this browser. Install Varial, formerly Freighter, then reload this page.");
    const network = await this.#network();
    if (network.passphrase !== this.#passphrase) throw new WalletError("network", `Your wallet is on ${network.name}. In its settings, open Network and choose Test Net. Then try again.`);
  }

  async #installed(): Promise<boolean> {
    return (await this.#answer(this.#api.isConnected())).isConnected;
  }

  async #network(): Promise<{ name: string; passphrase: string }> {
    const n = await this.#answer(this.#api.getNetworkDetails());
    this.#check(n.error);
    return { name: NETWORKS[n.network] ?? "another network", passphrase: n.networkPassphrase };
  }

  /** Answers at once if this site already has permission and the wallet is unlocked. */
  async #access(before = false): Promise<string> {
    const r = await this.#answer(this.#api.requestAccess(), this.#patience.person);
    if (r.error?.code === REJECTED)
      throw before
        ? new WalletError("locked", "Your wallet is locked or no longer connected to this site. Try again and answer its window.")
        : new WalletError("rejected", "You closed the wallet's window or said no. If it asked for a password, it was locked. Connect again to retry.");
    this.#check(r.error);
    if (!r.address) throw new WalletError("locked", "The wallet gave no address. Unlock it, then connect again.");
    return r.address;
  }

  #check(error?: { message: string }): void {
    if (error) throw new WalletError("failed", `The wallet reported a problem: ${error.message}`);
  }

  /** The extension never answers a page that was open before it was installed or updated. */
  #answer<T>(asked: Promise<T>, ms = this.#patience.quick): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new WalletError("silent", "The wallet didn't answer. Reload this page and try again.")), ms);
    });
    return Promise.race([asked, late]).finally(() => clearTimeout(timer));
  }
}
