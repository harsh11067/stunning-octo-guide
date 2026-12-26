import { Keypair, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { Lifeboat, QuantaSwitch, specs, spendableLumens } from "../src/index.ts";

const XLM = 10_000_000n;
const account = (balance: bigint, subEntries = 0, ext?: { selling: bigint; sponsored?: number; sponsoring?: number }) =>
  new xdr.AccountEntry({
    accountId: Keypair.random().xdrAccountId(),
    balance,
    seqNum: 1n,
    numSubEntries: subEntries,
    inflationDest: null,
    flags: 0,
    homeDomain: "",
    thresholds: new Uint8Array([1, 0, 0, 0]),
    signers: [],
    ext: ext
      ? xdr.AccountEntryExt.v1(
          new xdr.AccountEntryExtensionV1({
            liabilities: new xdr.Liabilities({ buying: 5n * XLM, selling: ext.selling }),
            ext:
              ext.sponsored === undefined
                ? xdr.AccountEntryExtensionV1Ext.v0()
                : xdr.AccountEntryExtensionV1Ext.v2(
                    new xdr.AccountEntryExtensionV2({ numSponsored: ext.sponsored, numSponsoring: ext.sponsoring!, signerSponsoringIDs: [], ext: xdr.AccountEntryExtensionV2Ext.v0() }),
                  ),
          }),
        )
      : xdr.AccountEntryExt.v0(),
  });

describe("the XLM an ordinary account can give away", () => {
  it("leaves the reserve, more of it with every entry", () => {
    expect(spendableLumens(account(100n * XLM))).toBe(99n * XLM);
    expect(spendableLumens(account(100n * XLM, 4))).toBe(97n * XLM);
    expect(spendableLumens(account(XLM / 2n))).toBe(0n);
  });
  it("leaves what is in offers, and counts sponsored entries the right way round", () => {
    expect(spendableLumens(account(100n * XLM, 0, { selling: 10n * XLM }))).toBe(89n * XLM);
    expect(spendableLumens(account(100n * XLM, 2, { selling: 0n, sponsored: 2, sponsoring: 0 }))).toBe(99n * XLM);
    expect(spendableLumens(account(100n * XLM, 0, { selling: 0n, sponsored: 0, sponsoring: 4 }))).toBe(97n * XLM);
  });
});

describe("Lifeboat", () => {
  it("knows its contract's functions", () => {
    const names = specs.lifeboat.funcs().map((f) => String(f.name));
    expect(names.sort()).toEqual(["alarm", "board", "boat", "distress", "evacuate", "keep_alive", "leave"]);
    const qs = QuantaSwitch.withFeeAccount("https://localhost", "test", Keypair.random());
    expect(new Lifeboat(qs, "C", "X").id).toBe("C");
  });
});
