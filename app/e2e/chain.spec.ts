import { type Page, expect, test } from "@playwright/test";

const PASSWORD = "correct horse battery";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole("tab", { name }).click();
const quiet = (page: Page) => expect(page.locator(".note.bad")).toHaveCount(0);

async function sheet(page: Page, action: string): Promise<string> {
  const words = await page.getByTestId("words").locator("li").allTextContents();
  expect(words).toHaveLength(24);
  await button(page, "I wrote them down").click();
  for (const field of await page.getByLabel(/^Word \d+$/).all()) {
    const n = Number((await page.locator(`label[for="${await field.getAttribute("id")}"]`).textContent())!.slice(5));
    await field.fill(words[n - 1]!);
  }
  await button(page, action).click();
  return words.join(" ");
}

/** Scan, Genesis and Arm. Returns the recovery words. */
async function arm(page: Page, unlock: () => Promise<void>): Promise<string> {
  await page.goto("/#/account");
  await button(page, "Create a test account").click();
  await expect(page.getByText("It holds 10,000 XLM")).toBeVisible();
  await button(page, "Continue to Genesis").click();
  await unlock();
  const words = await sheet(page, "Continue to Arm");
  await button(page, "Arm my account").click();
  await expect(page.getByRole("heading", { name: "Your account is armed" })).toBeVisible();
  await button(page, "Move everything").click();
  await expect(page.getByTestId("risk")).toHaveText("100 XLM");
  return words;
}
const withPassword = (page: Page) => async () => {
  await page.getByRole("radio", { name: /A password/ }).check();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("The same password again").fill(PASSWORD);
  await button(page, "Create my keys").click();
};
async function attack(page: Page, id: string, result: string) {
  const row = page.getByTestId(`attack-${id}`);
  await row.getByRole("button", { name: "Attack" }).click();
  await expect(row).toContainText(result);
}
async function pay(page: Page, amount: string, how: RegExp) {
  await page.getByLabel("Amount in XLM").fill(amount);
  const value = await page.getByLabel("Sign with").locator("option", { hasText: how }).getAttribute("value");
  await page.getByLabel("Sign with").selectOption(value!);
  await button(page, "Review payment").click();
  await expect(page.getByText(`Send ${amount} XLM to G`)).toBeVisible();
  await button(page, "Send it").click();
  await expect(page.getByText("Sent. See transaction")).toBeVisible();
}

test("ceremony, payments, attacks and a rehearsed Q-Day", async ({ page }) => {
  await arm(page, withPassword(page));

  await tab(page, "Limits");
  await button(page, "Create session key").click();
  await expect(page.getByText(/Session \d+: 50 XLM a day/)).toBeVisible();
  await tab(page, "Pay");
  await pay(page, "5", /Session key/);

  await tab(page, "Attack");
  await attack(page, "takeover", "Refused. An Ed25519 signature alone isn't enough");
  await attack(page, "drain", "Refused. That is more than the Ed25519 key may still spend");
  await attack(page, "replay", "Refused. That authorization was already used");
  await attack(page, "canary", "Refused. The signature isn't valid");
  await attack(page, "skim", "It worked. The allowance is what you accepted to risk");

  await tab(page, "Switch");
  await button(page, "Break Ed25519 (simulation)").click();
  await expect(page.getByRole("heading", { name: "Locked down" })).toBeVisible();
  await expect(page.getByTestId("risk")).toHaveText("0 XLM");
  await tab(page, "Attack");
  await attack(page, "skim", "Refused. The account is locked down");
  await tab(page, "Pay");
  await pay(page, "2", /^ML-DSA$/);
  await tab(page, "Switch");
  await button(page, "Finish the switch").click();
  await expect(page.getByText("The switch is complete.")).toBeVisible();
  await quiet(page);
});

test("a reload locks the keys, then Hybrid and the recovery sheet", async ({ page }) => {
  const words = await arm(page, withPassword(page));
  await page.reload();
  await page.getByLabel("Password").fill("not the password");
  await button(page, "Unlock").click();
  await expect(page.getByText("Wrong password.")).toBeVisible();
  await page.getByLabel("Password").fill(PASSWORD);
  await button(page, "Unlock").click();

  await tab(page, "Switch");
  await button(page, "Go Hybrid").click();
  await expect(page.getByRole("heading", { name: "Hybrid" })).toBeVisible();
  await button(page, "Use the sheet").click();
  await page.getByLabel("The 24 words, in order").fill(words.replace(/^\S+/, "zoo"));
  await button(page, "Continue").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("The 24 words, in order").fill(words);
  await button(page, "Continue").click();
  await sheet(page, "Install the new key");
  await expect(button(page, "Use the sheet")).toBeVisible();
  await tab(page, "Activity");
  await expect(page.getByText("Break-glass: new ML-DSA key")).toBeVisible();
  await tab(page, "Pay");
  await pay(page, "3", /Ed25519 and ML-DSA together/);
  await quiet(page);
});

test("a passkey yields the ML-DSA key and opens the vault again", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
  });
  await arm(page, async () => {
    await page.getByRole("radio", { name: /A passkey/ }).check();
    await button(page, "Create with a passkey").click();
  });
  await page.reload();
  await button(page, "Unlock with passkey").click();
  await pay(page, "4", /^ML-DSA$/);
  await quiet(page);
});
