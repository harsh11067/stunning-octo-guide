import { xdr } from "@stellar/stellar-sdk";
import type { AuthorizedCall, Submitter, TxResult } from "./client.ts";
import { QuantaError } from "./errors.ts";

/** Has a sponsor relayer pay the fee, so the user holds no Ed25519 key at all. */
export class Sponsored implements Submitter {
  readonly url: string;
  readonly address: string;

  private constructor(url: string, address: string) {
    this.url = url;
    this.address = address;
  }

  static async connect(url: string, passphrase: string): Promise<Sponsored> {
    const base = url.replace(/\/$/, "");
    const res = await fetch(`${base}/v1/info`);
    if (!res.ok) throw new Error(`sponsor answered ${res.status}`);
    const info = (await res.json()) as { address: string; passphrase: string };
    if (info.passphrase !== passphrase) throw new Error("the sponsor is on a different network");
    return new Sponsored(base, info.address);
  }

  async submit(call: AuthorizedCall): Promise<TxResult> {
    const res = await fetch(`${this.url}/v1/submit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        func: call.func.toXdr("base64"),
        auth: call.auth.map((a) => a.toXdr("base64")),
      }),
    });
    const body = (await res.json()) as {
      hash: string;
      value?: string;
      fee: string;
      cpu: number;
      bytes: number;
      error?: { code: string; message: string };
    };
    if (body.error) throw new QuantaError(body.error.code, body.error.message);
    return {
      hash: body.hash,
      value: body.value ? xdr.ScVal.fromXdr(body.value, "base64") : undefined,
      fee: BigInt(body.fee),
      cpu: body.cpu,
      bytes: body.bytes,
    };
  }
}
