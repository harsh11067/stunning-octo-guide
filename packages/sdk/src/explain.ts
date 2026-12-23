import { Address, StrKey, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { authorizer } from "./client.ts";

/** One call a signature would authorize, for clear signing. */
export interface ExplainedCall {
  depth: number;
  contract: string;
  fn: string;
  args: unknown[];
  /** Plain-language description of what is being authorized. */
  text: string;
  /** Changes who controls the account, as opposed to spending from it. */
  admin: boolean;
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

const show = (v: unknown): string =>
  typeof v === "string" && (StrKey.isValidContract(v) || StrKey.isValidEd25519PublicKey(v))
    ? short(v)
    : v instanceof Uint8Array
      ? `${v.length} bytes`
      : JSON.stringify(v, (_, x) =>
          typeof x === "bigint" ? `${x}` : x instanceof Uint8Array ? `${x.length} bytes` : x,
        );

/** Everything an authorization entry allows, including nested calls. */
export function explain(entry: xdr.SorobanAuthorizationEntry): ExplainedCall[] {
  const self = authorizer(entry);
  const out: ExplainedCall[] = [];
  const walk = (node: xdr.SorobanAuthorizedInvocation, depth: number) => {
    const f = node.function;
    if (f.type === "sorobanAuthorizedFunctionTypeContractFn") {
      const contract = Address.fromScAddress(f.contractFn.contractAddress).toString();
      const fn = String(f.contractFn.functionName);
      const args = f.contractFn.args.map((a) => scValToNative(a) as unknown);
      const admin = contract === self;
      const [from, to, amount] = args;
      const text = admin
        ? `CHANGE THIS ACCOUNT: ${fn}(${args.map(show).join(", ")})`
        : fn === "transfer" && args.length === 3
          ? `send ${amount} units of token ${short(contract)} from ${show(from)} to ${show(to)}`
          : `call ${fn}(${args.map(show).join(", ")}) on ${short(contract)}`;
      out.push({ depth, contract, fn, args, text, admin });
    } else {
      out.push({ depth, contract: "", fn: "create_contract", args: [], text: "deploy a new contract", admin: true });
    }
    for (const sub of node.subInvocations) walk(sub, depth + 1);
  };
  walk(entry.rootInvocation, 0);
  return out;
}
