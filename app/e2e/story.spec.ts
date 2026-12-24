import { expect, test } from "@playwright/test";

test("the loss limit follows the sliders, without WebGL too", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".root.flat")).toHaveCount(1);
  await page.getByRole("link", { name: "Limits", exact: true }).click();
  await page.getByLabel("Daily cap").fill("100");
  await page.getByLabel("Session length").fill("3");
  await expect(page.getByText("At most 300 XLM, then it expires")).toBeVisible();
});

test("the real canary's state is read from testnet", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Canary", exact: true }).click();
  await expect(page.getByText(/The real canary is alive/)).toBeVisible();
});

test("addresses are decoded, and secret keys are never kept", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Address", exact: true }).click();
  const field = page.getByLabel("Stellar address");
  await field.fill("GDVEU3DD4KOFECV66VIHWEZOYX4ZKR3WV27L464SIIPOU2IUI3JCZA57");
  await page.getByRole("button", { name: "Decode address" }).click();
  await expect(page.locator("#qs-msg code")).toHaveText("ea4a6c63 e29c520a bef5507b 132ec5f9 954776ae bebe7b92 421eea69 1446d22c");
  await field.fill("GDVEU3DD4KOFECV66VIHWEZOYX4ZKR3WV27L464SIIPOU2IUI3JCZA5A");
  await page.getByRole("button", { name: "Decode address" }).click();
  await expect(page.getByText("The checksum does not match")).toBeVisible();
  // The key of the address above: 32 bytes of 7. Not a real account.
  await field.fill("SADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP54X");
  await expect(field).toHaveValue("");
  await expect(page.getByText("That looks like a secret key")).toBeVisible();
});

test("the proof page lists what proof.json records", async ({ page }) => {
  await page.goto("/#/proof");
  await expect(page.locator("tbody tr")).toHaveCount(29);
  await expect(page.getByRole("cell", { name: "Refused: NonceUsed" })).toBeVisible();
});
