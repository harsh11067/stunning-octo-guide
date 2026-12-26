/** The Replay Lab in the browser, and the hand-over to the verifier. */
import { type LabNet, Lane, type Step, type Victim, guards } from "@quantaswitch/lab";
import { type AuthorizedCall, By, coSigned, landRefusal, rescueKeys, verifierKey } from "@quantaswitch/sdk";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { PASSPHRASE, RPC_URL, XLM, d } from "./config.ts";

export const NET: LabNet = {
  rpcUrl: RPC_URL,
  passphrase: PASSPHRASE,
  token: d.native_token,
  factory: d.v2.factory,
  canaries: [d.canary_ed25519, d.canary_p256],
  wasm: { canary: d.wasm.canary, market: d.v2.wasm.drill_market },
};

/** An account whose owner's word isn't enough: a program on another device has to agree. */
export class Handoff {
  readonly alice = Keypair.random().publicKey();
  readonly #lane: Lane;
  readonly #v: Victim;
  #call?: AuthorizedCall;

  private constructor(lane: Lane, v: Victim) {
    this.#lane = lane;
    this.#v = v;
  }
  /** `key` is what `qs-verify keygen` has printed. */
  static async open(key: string, on: (s: Step) => void): Promise<Handoff> {
    let ref: ReturnType<typeof verifierKey>;
    try {
      ref = verifierKey(key);
    } catch {
      throw new Error("That isn't what keygen prints. It is one line of 64 characters, 0 to 9 and a to f.");
    }
    const lane = await Lane.open(NET, on);
    const v = await lane.vault({ day: 10n, friends: guards(), shield: {} });
    const h = new Handoff(lane, v);
    await lane.create({ [h.alice]: 2n });
    await lane.did("owner", "The account has 1,000 XLM, and your verifier", v.addVerifier(ref));
    return h;
  }
  get account(): string {
    return this.#v.hot.id;
  }
  get thief(): string {
    return this.#lane.thief.publicKey();
  }
  /** Signs a request with the owner's key, as base64. With `lie` it isn't the one on the screen. */
  async request(lie: boolean): Promise<string> {
    const args = { by: By.owner, token: NET.token, to: lie ? this.thief : this.alice, amount: (lie ? 900n : 50n) * XLM };
    this.#call = await this.#v.signCall("queue_transfer", args, this.#v.owner, 840);
    // In short lines, because a terminal cuts pasted ones after 4095 characters.
    return this.#call.auth[0]!.toXdr("base64").replace(/.{76}/g, "$&\n");
  }
  /** Sends it with the owner's signature only. Resolves to the account's refusal. */
  async alone(): Promise<{ hash: string; error: string }> {
    const { hot } = this.#v;
    return landRefusal(this.#lane.qs.server, PASSPHRASE, this.#lane.payer, this.#call!, {
      names: hot.names,
      touches: [hot.id, ...NET.canaries],
      keys: rescueKeys(hot.id, { paid: [this.alice, this.thief] }),
      expect: "WitnessMissing",
    });
  }
  /** Sends what came back from the verifier. */
  async together(answer: string): Promise<string> {
    const entry = await coSigned(this.#call!.auth[0]!, async () => {
      try {
        return xdr.SorobanAuthorizationEntry.fromXdr(answer.replace(/\s/g, ""), "base64").toXdr();
      } catch {
        throw new Error("That isn't what the verifier prints. Copy the long line after its report.");
      }
    });
    return (await this.#lane.qs.submitter.submit({ ...this.#call!, auth: [entry] })).hash;
  }
}
