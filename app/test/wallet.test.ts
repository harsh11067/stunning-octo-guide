import { Account, Asset, Keypair, Networks, Operation, type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { Wallet, type WalletApi, type WalletProblem } from "../src/lib/wallet.ts";

const key = Keypair.random();
const me = key.publicKey();
const no = { code: -4, message: "The user rejected this request." };
const net = (network: string, networkPassphrase: string) => async () => ({ network, networkPassphrase, networkUrl: "" });

/** The answers follow what the extension's own source returns. */
const api = (over: Partial<WalletApi> = {}): WalletApi => ({
  isConnected: async () => ({ isConnected: true }),
  getNetworkDetails: net("TESTNET", Networks.TESTNET),
  requestAccess: async () => ({ address: me }),
  getAddress: async () => ({ address: me }),
  signTransaction: async (x) => {
    const tx = TransactionBuilder.fromXdr(x, Networks.TESTNET) as Transaction;
    tx.sign(key);
    return { signedTxXdr: tx.toXdr(), signerAddress: me };
  },
  ...over,
});
const wallet = (over?: Partial<WalletApi>) => new Wallet(api(over), Networks.TESTNET, { quick: 20, person: 40 });
const payment = () =>
  new TransactionBuilder(new Account(me, "1"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: "1" }))
    .setTimeout(60)
    .build();
const fails = (p: Promise<unknown>, problem: WalletProblem) => expect(p).rejects.toMatchObject({ name: "WalletError", problem });
const never = () => new Promise<never>(() => undefined);

describe("connecting", () => {
  it("returns the wallet's address", async () => expect(await wallet().connect()).toBe(me));
  it("says when there is no wallet, without asking for access", async () => {
    const requestAccess = vi.fn();
    await fails(wallet({ isConnected: async () => ({ isConnected: false }), requestAccess }).connect(), "missing");
    expect(requestAccess).not.toHaveBeenCalled();
  });
  it("says when the person refuses", () => fails(wallet({ requestAccess: async () => ({ address: "", error: no }) }).connect(), "rejected"));
  it("doesn't accept an empty address", () => fails(wallet({ requestAccess: async () => ({ address: "" }) }).connect(), "locked"));
  it("refuses another network", () => fails(wallet({ getNetworkDetails: net("PUBLIC", Networks.PUBLIC) }).connect(), "network"));
  it("goes by the passphrase, not by the network's name", () => fails(wallet({ getNetworkDetails: net("TESTNET", "something else") }).connect(), "network"));
  it("notices a network switched while the wallet's window was open", () => {
    const getNetworkDetails = vi.fn(net("PUBLIC", Networks.PUBLIC)).mockImplementationOnce(net("TESTNET", Networks.TESTNET));
    return fails(wallet({ getNetworkDetails }).connect(), "network");
  });
  it("doesn't wait forever", () => fails(wallet({ requestAccess: never }).connect(), "silent"));
  it("passes on the wallet's own errors", () => fails(wallet({ requestAccess: async () => ({ address: "", error: { code: -1, message: "internal" } }) }).connect(), "failed"));
});

describe("looking", () => {
  it("tells the states apart and never opens a window", async () => {
    const requestAccess = vi.fn();
    expect(await wallet({ requestAccess }).look()).toEqual({ state: "ready", address: me });
    expect(await wallet({ requestAccess, getAddress: async () => ({ address: "" }) }).look()).toEqual({ state: "closed" });
    expect(await wallet({ requestAccess, getNetworkDetails: net("PUBLIC", Networks.PUBLIC) }).look()).toEqual({ state: "network", network: "Mainnet" });
    expect(await wallet({ requestAccess, isConnected: async () => ({ isConnected: false }) }).look()).toEqual({ state: "missing" });
    expect(requestAccess).not.toHaveBeenCalled();
  });
});

describe("signing", () => {
  it("returns the signed transaction", async () => {
    const tx = payment();
    const signed = await wallet().signer(me).sign(tx);
    expect(key.verify(tx.hash(), signed.signatures[0]!.signature)).toBe(true);
  });
  it("never asks for a signature from another account or on another network", async () => {
    const signTransaction = vi.fn();
    await fails(wallet({ signTransaction, requestAccess: async () => ({ address: Keypair.random().publicKey() }) }).signer(me).sign(payment()), "account");
    await fails(wallet({ signTransaction, getNetworkDetails: net("PUBLIC", Networks.PUBLIC) }).signer(me).sign(payment()), "network");
    await fails(wallet({ signTransaction, requestAccess: async () => ({ address: "", error: no }) }).signer(me).sign(payment()), "locked");
    expect(signTransaction).not.toHaveBeenCalled();
  });
  it("says when the person doesn't approve", () => fails(wallet({ signTransaction: async () => ({ signedTxXdr: "", signerAddress: "", error: no }) }).signer(me).sign(payment()), "rejected"));
});
