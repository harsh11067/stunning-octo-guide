/**
 * The app against the real wallet extension, with a throwaway wallet made
 * inside it. Nothing is mocked. Get the extension first:
 *   scripts/get-wallet-extension.sh && npm run app:test -- wallet
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { type BrowserContext, type Page, chromium, expect, test } from "@playwright/test";
import { Horizon, Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { button, sheet, withPassword } from "./steps.ts";

const EXTENSION = resolve(process.env.WALLET_EXTENSION ?? resolve(import.meta.dirname, "../../target/wallet-extension"));
const PASSWORD = "Throwaway-123";
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");

/** The wallet's own page, driven like a person would. */
class WalletPage {
  private constructor(readonly page: Page, readonly home: string) {}

  static async create(context: BrowserContext): Promise<WalletPage> {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const home = `chrome-extension://${worker.url().split("/")[2]}/index.html`;
    const page = await context.newPage();
    await page.goto(home);
    await page.getByText("Create new wallet").click();
    await page.locator("#new-password-input").fill(PASSWORD);
    await page.locator("#confirm-password-input").fill(PASSWORD);
    await page.locator("#termsOfUse-input").check({ force: true });
    await page.getByText("Confirm").click();
    await page.getByText("Do this later").click();
    await expect(page.getByText("You’re all set!")).toBeVisible();
    return new WalletPage(page, home);
  }
  async #settings() {
    await this.page.goto("about:blank");
    await this.page.goto(`${this.home}#/`);
    await this.page.getByTestId("account-chip").click();
    await this.page.getByTestId("account-sheet-settings").click();
  }
  async network(name: "Main Net" | "Test Net") {
    await this.#settings();
    await this.page.getByTestId("settings-network-link").click();
    await this.page.getByTestId("network-settings-select").selectOption(name);
    await this.page.waitForTimeout(500);
  }
  async lock() {
    await this.#settings();
    await this.page.getByTestId("settings-lock-freighter").click();
    await expect(this.page.getByTestId("unlock-account")).toBeVisible();
  }
}

const popup = (context: BrowserContext, act: () => Promise<void>): Promise<Page> => Promise.all([context.waitForEvent("page"), act()]).then(([p]) => p);
async function unlock(p: Page) {
  await p.getByTestId("enter-password-input").fill(PASSWORD);
  await p.getByTestId("enter-password-submit").click();
}

test("without a wallet, the page says so", async ({ page }) => {
  await page.goto("/#/account");
  await button(page, "Connect wallet").click();
  await expect(page.getByText("No wallet was found in this browser.")).toBeVisible();
});

test("the real extension connects, refuses, locks, switches network and moves an account", async ({ baseURL, launchOptions }) => {
  test.skip(!existsSync(EXTENSION), "run scripts/get-wallet-extension.sh first");
  test.setTimeout(360_000);
  const context = await chromium.launchPersistentContext("", {
    ...launchOptions,
    baseURL,
    // Extensions need the full browser, not Playwright's headless shell.
    ...(launchOptions.executablePath ? {} : { channel: "chromium" }),
    headless: false,
    args: ["--headless=new", "--disable-3d-apis", `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    viewport: { width: 1280, height: 860 },
    reducedMotion: "reduce",
  });
  context.setDefaultTimeout(30_000);
  try {
    const wallet = await WalletPage.create(context);
    const app = await context.newPage();
    await app.goto("/#/account");
    const connect = () => button(app, "Connect wallet").click();
    const line = app.getByTestId("wallet");

    await test.step("wrong network", async () => {
      await connect();
      await expect(app.getByText("Your wallet is on Mainnet.")).toBeVisible();
      await wallet.network("Test Net");
    });
    await test.step("rejected, then closed", async () => {
      let p = await popup(context, connect);
      await p.getByRole("button", { name: "Cancel" }).click();
      await expect(app.getByText("You closed the wallet's window or said no.")).toBeVisible();
      p = await popup(context, connect);
      await p.getByTestId("grant-access-view").waitFor();
      await expect(app.getByText("Waiting for your wallet.")).toBeVisible();
      await p.close();
      await expect(app.getByText("You closed the wallet's window or said no.")).toBeVisible();
      await expect(line).toHaveCount(0);
    });
    await test.step("locked: the wallet asks for its password, then for permission", async () => {
      await wallet.lock();
      const p = await popup(context, connect);
      await unlock(p);
      await p.getByRole("button", { name: /^Connect/ }).click();
      await expect(line).toHaveAttribute("data-state", "ready");
    });

    const address = (await line.locator("a.mono").getAttribute("title"))!;
    await test.step("the address is the wallet's own, and new to testnet", async () => {
      Keypair.fromPublicKey(address);
      await wallet.page.goto("about:blank");
      await wallet.page.goto(`${wallet.home}#/`);
      await wallet.page.getByTestId("account-chip").click();
      await expect(wallet.page.getByText(`${address.slice(0, 4)}…${address.slice(-4)}`).first()).toBeVisible();
      await expect(app.getByRole("heading", { name: "This account isn't on testnet yet" })).toBeVisible();
      await button(app, "Get test XLM").click();
      await expect(app.getByText("It holds 10,000 XLM")).toBeVisible();
    });
    await test.step("the page notices a lock and another network", async () => {
      await wallet.lock();
      await expect(line).toHaveAttribute("data-state", "closed");
      const p = await popup(context, () => button(app, "Connect again").click());
      await unlock(p);
      await p.getByRole("button", { name: /^Connect/ }).click();
      await expect(line).toHaveAttribute("data-state", "ready");
      await wallet.network("Main Net");
      await expect(line).toHaveAttribute("data-state", "network");
      await expect(line).toContainText("Your wallet is on Mainnet.");
      await wallet.network("Test Net");
      await expect(line).toHaveAttribute("data-state", "ready");
    });
    await test.step("disconnect, reconnect, reload", async () => {
      await button(app, "Disconnect").click();
      await connect();
      await expect(line).toHaveAttribute("data-state", "ready");
      await app.reload();
      await expect(line).toHaveAttribute("data-state", "ready");
    });
    await test.step("ceremony: every transaction is approved in the wallet", async () => {
      await button(app, "Continue to Genesis").click();
      await withPassword(app)();
      await sheet(app, "Continue to Arm");
      await button(app, "Arm my account").click();
      await expect(app.getByRole("heading", { name: "Your account is armed" })).toBeVisible();
      const refused = await popup(context, () => button(app, "Move everything").click());
      await refused.getByRole("button", { name: "Cancel" }).click();
      await expect(app.getByText("You didn't approve this in your wallet")).toBeVisible();

      await test.step("the same account boards the Lifeboat with one signature", async () => {
        const boat = await context.newPage();
        await boat.goto("/#/lifeboat");
        await button(boat, "Take it from my wallet").click();
        await expect(boat.getByRole("heading", { name: "This account has no lifeboat" })).toBeVisible();
        // The haven is the account that was armed a moment ago.
        await expect(boat.getByLabel("Haven")).toHaveValue(/^C[A-Z2-7]{55}$/);
        const ask = await popup(context, () => button(boat, "Board with my wallet").click());
        await ask.getByTestId("sign-transaction-sign").click();
        await expect(boat.getByTestId("aboard")).toContainText("Nothing is wrong", { timeout: 60_000 });
        await expect(boat.getByTestId("aboard")).toContainText(/9,99\d(\.\d+)? XLM/);
        await boat.close();
      });

      context.on("page", (p) => void p.getByTestId("sign-transaction-sign").click().catch(() => undefined));
      await button(app, "Move everything").click();
      await expect(app.getByTestId("risk")).toHaveText("100 XLM", { timeout: 120_000 });
    });
    await test.step("the network has the wallet's signature", async () => {
      const { records } = await horizon.transactions().forAccount(address).order("desc").limit(10).call();
      const mine = records.filter((r) => r.source_account === address);
      expect(mine.length).toBeGreaterThan(0);
      for (const r of mine) {
        const tx = TransactionBuilder.fromXdr(r.envelope_xdr, Networks.TESTNET);
        expect(tx.signatures.some((s) => Keypair.fromPublicKey(address).verify(tx.hash(), s.signature))).toBe(true);
        console.log(`signed by the extension: ${r.hash}`);
      }
    });
  } finally {
    await context.close();
  }
});
