import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";

// Real attacks on testnet, sent by the browser. Needs Friendbot and about two minutes.
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });

for (const [id, name, lost, kept] of [["coincheck", "Coincheck", "1,000", "0"], ["binance", "Binance", "100", "40"]] as const)
  test(`the browser replays ${name} by itself and gets the recorded result`, async ({ page }) => {
    await page.goto(`/#/lab/${id}`);
    const old = await page.getByTestId("side-shielded").locator(".mono").first().getAttribute("title");
    await button(page, "Run it now").click();
    await expect(button(page, "Run it once more")).toBeEnabled({ timeout: 170_000 });
    await expect(page.getByTestId("side-baseline")).toContainText(`${lost} of 1,000 XLM stolen`);
    await expect(page.getByTestId("side-shielded")).toContainText(`${kept} of 1,000 XLM stolen`);
    await expect(page.getByTestId("replay").locator(".note.bad")).toHaveCount(0);
    expect(await page.getByTestId("side-shielded").locator(".mono").first().getAttribute("title")).not.toBe(old);
  });

// QS_VERIFY=path of the program, from `cargo build --release -p qs-verify`.
const program = process.env.QS_VERIFY ?? join(import.meta.dirname, "../../target/release/qs-verify");
test("the page lies, and the separate verifier tells", async ({ page }) => {
  test.skip(!existsSync(program), "qs-verify isn't built");
  test.setTimeout(300_000);
  const key = join(mkdtempSync(join(tmpdir(), "qs-")), "key");
  const verifier = (input: string | undefined, ...args: string[]) => execFileSync(program, [...args, "--key", key], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  const printed = verifier(undefined, "keygen");

  await page.goto("/#/shield");
  await page.getByLabel("What keygen has printed").fill(printed);
  await button(page, "Build the account").click();
  await expect(button(page, "Sign as the owner")).toBeEnabled({ timeout: 200_000 });
  const alice = /G[A-Z0-9]{5}…[A-Z0-9]{6}/.exec(await page.locator(".screen").innerText())![0].split("…") as [string, string];
  const request = page.getByTestId("request");

  await button(page, "Sign as the owner").click();
  await expect(request).toBeVisible();
  const lie = await request.inputValue();
  expect(Math.max(...lie.split("\n").map((l) => l.length))).toBeLessThan(80);
  const told = verifier(lie, "inspect");
  expect(told).toContain("900 XLM");
  expect(told).not.toContain(alice[1]);
  await button(page, "Send it without asking").click();
  await expect(page.getByTestId("handoff")).toContainText("Refused. The verifier hasn't agreed to this.", { timeout: 60_000 });

  await button(page, "Let it be honest").click();
  await button(page, "Sign as the owner").click();
  await expect(request).toBeVisible();
  const honest = await request.inputValue();
  expect(verifier(honest, "inspect")).toContain(alice[1]);
  await page.getByLabel("The long line it printed, if you agreed").fill(verifier(honest, "sign", "--unattended", "--allow", "new-payee,large"));
  await button(page, "Send it with both signatures").click();
  await expect(page.getByTestId("handoff")).toContainText("The payment is in the queue", { timeout: 60_000 });
});
