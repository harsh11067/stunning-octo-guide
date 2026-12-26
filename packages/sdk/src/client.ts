import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  authorizeEntry,
  contract,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { ACCOUNT_ERRORS, CANARY_ERRORS, type ErrorNames, OutcomeUnknown, QuantaError, parseError } from "./errors.ts";
import type { PqKey, PqKeyRef, PqSignature, Signer } from "./keys.ts";
import {
  ACCOUNT_SPEC,
  CANARY_SPEC,
  FACTORY_SPEC,
  INCIDENTS_SPEC,
  LIFEBOAT_SPEC,
  POLICY_SPEC,
  RELEASES_SPEC,
  RESCUE_FACTORY_SPEC,
  RESCUE_SPEC,
  VERIFIER_SPEC,
} from "./specs.generated.ts";

export const specs = {
  account: new contract.Spec(ACCOUNT_SPEC),
  canary: new contract.Spec(CANARY_SPEC),
  factory: new contract.Spec(FACTORY_SPEC),
  policy: new contract.Spec(POLICY_SPEC),
  verifier: new contract.Spec(VERIFIER_SPEC),
  rescue: new contract.Spec(RESCUE_SPEC),
  rescueFactory: new contract.Spec(RESCUE_FACTORY_SPEC),
  releases: new contract.Spec(RELEASES_SPEC),
  incidents: new contract.Spec(INCIDENTS_SPEC),
  lifeboat: new contract.Spec(LIFEBOAT_SPEC),
};

export interface SpendLimit {
  token: string;
  per_period: bigint;
  period_ledgers: number;
}
export interface Guardians {
  members: string[];
  threshold: number;
  delay_ledgers: number;
}
export interface ArmParams {
  pq: PqKeyRef;
  breakglass_root?: Uint8Array;
  canaries: string[];
  classical_sunset?: number;
  allowances: SpendLimit[];
  guardians: Guardians;
  min_hybrid_ledgers: number;
}
export type Genesis = { tag: "Classical" } | { tag: "Armed"; values: [ArmParams] };
export interface InitConfig {
  classical: Uint8Array;
  genesis: Genesis;
}
export interface SessionParams {
  key: { tag: "Ed25519"; values: [Uint8Array] } | { tag: "MlDsa"; values: [PqKeyRef] };
  limits: SpendLimit[];
  expires_at: number;
}

/** A contract call together with the authorizations it carries. */
export interface AuthorizedCall {
  func: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
  /** Resources seen while recording. They don't include `__check_auth`. */
  recorded?: xdr.SorobanTransactionData;
  /** Error names of the contract called, if it isn't a v1 account. */
  names?: ErrorNames;
}

/** Pays the fee and puts a call on chain. */
export interface Submitter {
  /** Account used as the transaction source while simulating. */
  readonly address: string;
  submit(call: AuthorizedCall): Promise<TxResult>;
}

export interface TxResult {
  hash: string;
  value?: xdr.ScVal;
  /** What the transaction was charged, in stroops. */
  fee: bigint;
  cpu: number;
  bytes: number;
}

/** Signs for a custom account of another kind, in that account's own format. */
export type ForeignSigner = (payload: Uint8Array) => xdr.ScVal | Promise<xdr.ScVal>;

export interface CallOptions {
  /** Signers for each account that must authorize. */
  signers?: Record<string, Signer | ForeignSigner | Keypair>;
  /** Ledgers until the authorization expires. Default: 60, about 5 minutes. */
  validFor?: number;
}

const signatureType = specs.account.getFunc("__check_auth").inputs[1]!.type;

const ok = (
  sim: rpc.Api.SimulateTransactionResponse,
  names: ErrorNames,
): rpc.Api.SimulateTransactionSuccessResponse => {
  if (rpc.Api.isSimulationError(sim)) throw parseError(sim.error, sim.events, names);
  return sim as rpc.Api.SimulateTransactionSuccessResponse;
};

/** `Result` returns arrive wrapped. An error would have failed the simulation. */
export const unwrap = (v: unknown): unknown => (v instanceof contract.Ok ? v.unwrap() : v);

export class QuantaSwitch {
  readonly server: rpc.Server;
  readonly passphrase: string;
  readonly submitter: Submitter;

  constructor(o: { server: rpc.Server; passphrase: string; submitter: Submitter }) {
    this.server = o.server;
    this.passphrase = o.passphrase;
    this.submitter = o.submitter;
  }

  /** A client whose transactions are paid by an Ed25519 fee account. */
  static withFeeAccount(rpcUrl: string, passphrase: string, payer: Keypair | TxSigner): QuantaSwitch {
    const server = new rpc.Server(rpcUrl);
    const submitter = new FeeAccount(server, passphrase, payer);
    return new QuantaSwitch({ server, passphrase, submitter });
  }

  account(id: string): QuantaAccount {
    return new QuantaAccount(this, id);
  }
  canary(id: string): QuantumCanary {
    return new QuantumCanary(this, id);
  }
  factory(id: string): QuantaFactory {
    return new QuantaFactory(this, id);
  }

  /** Simulates without sending, and returns the raw result. */
  async read(id: string, fn: string, args: xdr.ScVal[], names: ErrorNames = ACCOUNT_ERRORS): Promise<xdr.ScVal> {
    const func = invocation(id, fn, args);
    const sim = ok(await this.server.simulateTransaction(this.#tx({ func, auth: [] })), names);
    return sim.result!.retval;
  }

  /** Finds out which authorizations a call needs, without signing any. */
  async prepare(id: string, fn: string, args: xdr.ScVal[], names: ErrorNames = ACCOUNT_ERRORS): Promise<AuthorizedCall & { ledger: number }> {
    const func = invocation(id, fn, args);
    const sim = ok(await this.server.simulateTransaction(this.#tx({ func, auth: [] })), names);
    return { func, auth: sim.result?.auth ?? [], recorded: sim.transactionData.build(), ledger: sim.latestLedger, names };
  }

  /** Signs one entry of a prepared call. It stays valid until ledger `until`. */
  signEntry(entry: xdr.SorobanAuthorizationEntry, signer: Signer | ForeignSigner | Keypair, until: number): Promise<xdr.SorobanAuthorizationEntry> {
    if (signer instanceof Keypair) return authorizeEntry(entry, signer, until, this.passphrase);
    return authorizeEntry(
      entry,
      async (_, payload) => {
        const s = await signer(payload);
        return { signatureScVal: s instanceof xdr.ScVal ? s : specs.account.nativeToScVal(s, signatureType) };
      },
      until,
      this.passphrase,
    );
  }

  /**
   * Prepares a call and signs everything it needs. Simulation in record mode
   * doesn't run `__check_auth`, so whoever submits the result has to simulate
   * again with the signed entries.
   */
  async authorize(
    id: string,
    fn: string,
    args: xdr.ScVal[],
    { signers = {}, validFor = 60 }: CallOptions = {},
    names: ErrorNames = ACCOUNT_ERRORS,
  ): Promise<AuthorizedCall> {
    const { func, auth, recorded, ledger } = await this.prepare(id, fn, args, names);
    const signed = await Promise.all(
      auth.map((entry) => {
        const who = authorizer(entry);
        if (who === undefined) return entry; // covered by the transaction source
        const signer = signers[who];
        if (!signer) throw new Error(`${who} must authorize ${fn}, but has no signer`);
        return this.signEntry(entry, signer, ledger + validFor);
      }),
    );
    return { func, auth: signed, recorded, names };
  }

  /**
   * Signs a call that the contract refuses before anything could be recorded.
   * `who` signs exactly this call. Only good for showing that it is refused.
   */
  async authorizeUnrecorded(id: string, fn: string, args: xdr.ScVal[], who: string, signer: Signer | ForeignSigner | Keypair, names?: ErrorNames): Promise<AuthorizedCall> {
    const func = invocation(id, fn, args);
    if (func.type !== "hostFunctionTypeInvokeContract") throw new Error("unreachable");
    const nonce = new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getBigInt64(0);
    const address = Address.fromString(who).toScAddress();
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
        new xdr.SorobanAddressCredentials({ address, nonce, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(func.invokeContract),
        subInvocations: [],
      }),
    });
    const used = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: address,
        key: xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce })),
        durability: xdr.ContractDataDurability.temporary,
      }),
    );
    const { sequence } = await this.server.getLatestLedger();
    return { func, auth: [await this.signEntry(entry, signer, sequence + 60)], recorded: new SorobanDataBuilder().setReadWrite([used]).build(), names };
  }

  async invoke(
    id: string,
    fn: string,
    args: xdr.ScVal[],
    options?: CallOptions,
    names: ErrorNames = ACCOUNT_ERRORS,
  ): Promise<TxResult> {
    return this.submitter.submit(await this.authorize(id, fn, args, options, names));
  }

  async transfer(
    token: string,
    from: string,
    to: string,
    amount: bigint,
    signer: Signer | ForeignSigner | Keypair,
  ): Promise<TxResult> {
    return this.invoke(token, "transfer", transferArgs(from, to, amount), {
      signers: { [from]: signer },
    });
  }

  #tx(call: AuthorizedCall): Transaction {
    // Simulation ignores the sequence number.
    return buildTx(new Account(this.submitter.address, "0"), this.passphrase, call);
  }
}

/**
 * The address an entry speaks for, or `undefined` for the transaction source.
 * Protocol 30 nodes issue V2 credentials, whose payload also binds the address.
 */
export function authorizer(entry: xdr.SorobanAuthorizationEntry): string | undefined {
  const c = entry.credentials;
  switch (c.type) {
    case "sorobanCredentialsSourceAccount":
      return undefined;
    case "sorobanCredentialsAddress":
      return Address.fromScAddress(c.address.address).toString();
    case "sorobanCredentialsAddressV2":
      return Address.fromScAddress(c.addressV2.address).toString();
    default:
      throw new Error(`unsupported credentials: ${c.type}`);
  }
}

export const transferArgs = (from: string, to: string, amount: bigint): xdr.ScVal[] => [
  Address.fromString(from).toScVal(),
  Address.fromString(to).toScVal(),
  xdr.ScVal.scvI128(
    new xdr.Int128Parts({ hi: amount >> 64n, lo: amount & 0xffffffffffffffffn }),
  ),
];

export function invocation(id: string, fn: string, args: xdr.ScVal[]): xdr.HostFunction {
  return (new Contract(id).call(fn, ...args).body as { invokeHostFunctionOp: xdr.InvokeHostFunctionOp })
    .invokeHostFunctionOp.hostFunction;
}

export function buildTx(
  source: Account,
  passphrase: string,
  { func, auth }: AuthorizedCall,
): Transaction {
  return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(120)
    .build();
}

export interface FeeAccountOptions {
  /**
   * Set this when calls come from someone else. Simulating a call without auth
   * entries normally *adds* whatever the source account could authorize, so a
   * stranger could spend the fee account's own balance. Strict mode never does.
   */
  strict?: boolean;
  /** Refuse transactions whose maximum fee is above this many stroops. */
  maxFee?: bigint;
}

/** An Ed25519 account whose key lives elsewhere, such as in a browser wallet. */
export interface TxSigner {
  address: string;
  sign(tx: Transaction): Promise<Transaction>;
}

/** Submits transactions paid by one Ed25519 account. */
export class FeeAccount implements Submitter {
  readonly server: rpc.Server;
  readonly passphrase: string;
  readonly #key: Keypair | TxSigner;
  readonly #options: FeeAccountOptions;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(server: rpc.Server, passphrase: string, key: Keypair | TxSigner, options: FeeAccountOptions = {}) {
    this.#options = options;
    this.server = server;
    this.passphrase = passphrase;
    this.#key = key;
  }

  get address(): string {
    return this.#key instanceof Keypair ? this.#key.publicKey() : this.#key.address;
  }

  /** One at a time: transactions of one account are ordered by sequence number. */
  submit(call: AuthorizedCall): Promise<TxResult> {
    const run = this.#queue.then(() => this.#submit(call));
    this.#queue = run.catch(() => {});
    return run;
  }

  async #submit(call: AuthorizedCall): Promise<TxResult> {
    const raw = buildTx(await this.server.getAccount(this.address), this.passphrase, call);
    // Runs `__check_auth` for real, so its cost is part of the budget and a bad
    // authorization fails here instead of on chain.
    const mode = call.auth.length > 0 || this.#options.strict ? "enforce" : undefined;
    const sim = ok(await this.server.simulateTransaction(raw, undefined, mode), call.names ?? ACCOUNT_ERRORS);
    const tx = rpc.assembleTransaction(raw, sim).build();
    const { maxFee } = this.#options;
    if (maxFee !== undefined && BigInt(tx.fee) > maxFee)
      throw new QuantaError("FeeTooHigh", `the fee of ${tx.fee} stroops is above the limit of ${maxFee}`);
    return this.send(tx, call.names);
  }

  async send(unsigned: Transaction, names?: ErrorNames): Promise<TxResult> {
    let tx = unsigned;
    if (this.#key instanceof Keypair) tx.sign(this.#key);
    else tx = await this.#key.sign(unsigned);
    // A wallet may only add a signature. Anything else changes the hash.
    if (hex(tx.hash()) !== hex(unsigned.hash())) throw new Error("the wallet returned a different transaction");
    const res = await sendAndWait(this.server, tx);
    if (res.status !== "SUCCESS") throw txFailure(res, tx, names);
    return {
      hash: hex(tx.hash()),
      value: res.returnValue,
      ...resources(tx, res),
    };
  }
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function resources(tx: Transaction, res: rpc.Api.GetTransactionResponse) {
  const envelope = tx.toEnvelope();
  const ext = envelope.type === "envelopeTypeTx" ? envelope.v1.tx.ext : undefined;
  return {
    fee: "resultXdr" in res ? BigInt(res.resultXdr.feeCharged) : 0n,
    cpu: Number(ext && "sorobanData" in ext ? ext.sorobanData.resources.instructions : 0),
    bytes: envelope.toXdr().length,
  };
}

export async function sendAndWait(
  server: rpc.Server,
  tx: Transaction,
): Promise<rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse> {
  for (let attempt = 0; ; attempt++) {
    const sent = await server.sendTransaction(tx);
    if (sent.status === "ERROR")
      throw parseError(`transaction rejected: ${JSON.stringify(sent.errorResult ?? sent.status)}`, []);
    if (sent.status !== "TRY_AGAIN_LATER") break;
    if (attempt === 5) throw new Error("the network is busy, try again later");
    await new Promise((r) => setTimeout(r, 2_000));
  }
  const res = await server.pollTransaction(hex(tx.hash()), { attempts: 60, sleepStrategy: () => 1_000 }).catch((e: unknown) => {
    throw new OutcomeUnknown(`transaction ${hex(tx.hash())} was sent, but the node stopped answering`, { cause: e });
  });
  if (res.status === "NOT_FOUND") throw new OutcomeUnknown(`transaction ${hex(tx.hash())} did not land`);
  return res;
}

/** The typed reason why a landed transaction failed. */
export function txFailure(
  res: rpc.Api.GetFailedTransactionResponse,
  tx: Transaction,
  names: ErrorNames = ACCOUNT_ERRORS,
): QuantaError {
  const e = parseError(`transaction ${hex(tx.hash())} failed`, res.diagnosticEventsXdr ?? [], names);
  e.fee = resources(tx, res).fee;
  return e;
}

export class QuantaAccount {
  readonly qs: QuantaSwitch;
  readonly id: string;
  constructor(qs: QuantaSwitch, id: string) {
    this.qs = qs;
    this.id = id;
  }

  /** Any account function, by its contract name and argument names. */
  call(fn: string, args: object, signer: Signer): Promise<TxResult> {
    return this.qs.invoke(this.id, fn, specs.account.funcArgsToScVals(fn, args), {
      signers: { [this.id]: signer },
    });
  }

  async view<T>(fn: string, args: object = {}): Promise<T> {
    const v = await this.qs.read(this.id, fn, specs.account.funcArgsToScVals(fn, args));
    return unwrap(specs.account.funcResToNative(fn, v)) as T;
  }

  prove(key: PqKey): PqSignature {
    return key.proveFor(this.id, this.qs.passphrase);
  }

  arm(params: ArmParams, key: PqKey, signer: Signer): Promise<TxResult> {
    return this.call("arm", { params, pop: this.prove(key) }, signer);
  }
  rotatePq(key: PqKey, signer: Signer): Promise<TxResult> {
    return this.call("rotate_pq", { new: key.ref, pop: this.prove(key) }, signer);
  }
  breakglassRotate(key: PqKey, newRoot: Uint8Array, signer: Signer): Promise<TxResult> {
    const args = { new_pq: key.ref, new_root: newRoot, pop: this.prove(key) };
    return this.call("breakglass_rotate", args, signer);
  }
  async addSession(params: SessionParams, signer: Signer): Promise<TxResult & { id: number }> {
    const r = await this.call("add_session", { params }, signer);
    return { ...r, id: (r.value as xdr.ScVal & { u32: number }).u32 };
  }
  /** `guardians` maps each approving guardian's address to its signer. */
  recoveryInitiate(
    key: PqKey,
    guardians: Record<string, Signer | Keypair>,
    newBreakglassRoot?: Uint8Array,
  ): Promise<TxResult> {
    const args = specs.account.funcArgsToScVals("recovery_initiate", {
      new_pq: key.ref,
      new_breakglass_root: newBreakglassRoot,
      pop: this.prove(key),
      approvers: Object.keys(guardians),
    });
    return this.qs.invoke(this.id, "recovery_initiate", args, { signers: guardians });
  }
  /** Permissionless once the delay has passed. */
  recoveryExecute(): Promise<TxResult> {
    return this.qs.invoke(this.id, "recovery_execute", []);
  }
  /** Permissionless. */
  syncCanaries(): Promise<TxResult> {
    return this.qs.invoke(this.id, "sync_canaries", []);
  }
}

export class QuantumCanary {
  readonly qs: QuantaSwitch;
  readonly id: string;
  constructor(qs: QuantaSwitch, id: string) {
    this.qs = qs;
    this.id = id;
  }
  async view<T>(fn: string, args: object = {}): Promise<T> {
    const v = await this.qs.read(this.id, fn, specs.canary.funcArgsToScVals(fn, args), CANARY_ERRORS);
    return unwrap(specs.canary.funcResToNative(fn, v)) as T;
  }
  async messageFor(claimant: string): Promise<Uint8Array> {
    return new Uint8Array(await this.view<Uint8Array>("message_for", { claimant }));
  }
  trip(claimant: string, sig: Uint8Array): Promise<TxResult> {
    const args = specs.canary.funcArgsToScVals("trip", { claimant, sig });
    return this.qs.invoke(this.id, "trip", args, undefined, CANARY_ERRORS);
  }
  fund(from: string, amount: bigint, signer: Signer | Keypair): Promise<TxResult> {
    const args = specs.canary.funcArgsToScVals("fund", { from, amount });
    return this.qs.invoke(this.id, "fund", args, { signers: { [from]: signer } }, CANARY_ERRORS);
  }
}

export class QuantaFactory {
  readonly qs: QuantaSwitch;
  readonly id: string;
  constructor(qs: QuantaSwitch, id: string) {
    this.qs = qs;
    this.id = id;
  }
  /** The address `deploy` will use. It commits to all of `init`. */
  async predict(salt: Uint8Array, init: InitConfig): Promise<string> {
    const args = specs.factory.funcArgsToScVals("predict", { salt, init });
    return specs.factory.funcResToNative("predict", await this.qs.read(this.id, "predict", args));
  }
  /** Deploys an account. Pass `pq` when `init.genesis` is Armed. */
  async deploy(
    salt: Uint8Array,
    init: InitConfig,
    pq?: PqKey,
  ): Promise<TxResult & { account: QuantaAccount }> {
    const id = await this.predict(salt, init);
    const pop = pq?.proveFor(id, this.qs.passphrase);
    const args = specs.factory.funcArgsToScVals("deploy", { salt, init, pop });
    const r = await this.qs.invoke(this.id, "deploy", args);
    return { ...r, account: this.qs.account(id) };
  }
}
