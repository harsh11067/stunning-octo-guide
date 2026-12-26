import { type Page, expect, test } from "@playwright/test";
import { Keypair } from "@stellar/stellar-sdk";
import deployments from "../../deployments.json" with { type: "json" };
import proof from "../../proof.json" with { type: "json" };

// These pages against the real networks: Horizon, Stellar RPC and Friendbot.
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
/** Testnet's Friendbot, a classic account that always exists. */
const FRIENDBOT = "GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR";
/** Mainnet's burn address: 55 billion XLM and no signer at all. */
const BURNED = "GALAXYVOIDAOPZTDLHILAJQKCVVFMD4IKLXLSZV5YHO7VY74IWZILUTO";

test("the Radar tells exposed, protected and dead accounts apart", async ({ page }) => {
  await page.goto(`/#/radar/${FRIENDBOT}`);
  const verdict = page.getByTestId("verdict");
  await expect(verdict.getByRole("heading", { name: "Exposed" })).toBeVisible();
  await verdict.getByLabel("Your armed account").fill(proof.contracts.example_account);
  await button(page, "Make a plan").click();
  await expect(verdict.getByText(/^Move [\d,.]+ XLM to the new account\.$/)).toBeVisible();

  const field = page.locator("#radar");
  await field.fill(proof.contracts.example_account);
  await button(page, "Scan it").click();
  await expect(verdict.getByRole("heading", { name: "Protected" })).toBeVisible();
  await field.fill(deployments.factory);
  await button(page, "Scan it").click();
  await expect(verdict.getByRole("heading", { name: "Some other contract" })).toBeVisible();

  await button(page, "Mainnet").click();
  await field.fill(BURNED);
  await button(page, "Scan it").click();
  await expect(verdict.getByRole("heading", { name: "No Ed25519 key in charge" })).toBeVisible();
  await field.fill(Keypair.random().secret());
  await expect(field).toHaveValue("");
  await expect(page.getByRole("alert")).toContainText("looks like a secret key");
});

test("both canaries hold the published keys and refuse a forgery", async ({ page }) => {
  await page.goto("/#/canary");
  for (const curve of ["Ed25519", "P-256"]) {
    const box = page.getByTestId(`canary-${curve}`);
    await expect(box.getByText("Alive, read from testnet just now")).toBeVisible();
    await box.getByRole("button", { name: "Work out the key here" }).click();
    await expect(box.getByText("Your browser got the same key that the contract holds.")).toBeVisible();
    await box.getByRole("button", { name: "Forge a signature" }).click();
    await expect(box.getByText("Refused. The signature isn't valid.")).toBeVisible();
  }
  const box = page.getByTestId("canary-P-256");
  await box.getByRole("button", { name: "Add 10 test XLM" }).click();
  await expect(box.getByText("The bounty grew by 10 test XLM.")).toBeVisible();

  const drill = page.getByTestId("drill");
  await drill.getByRole("button", { name: "P-256", exact: true }).click();
  await drill.getByRole("button", { name: "Break P-256 (simulation)" }).click();
  await expect(drill.getByText("Tripped for good, and the bounty was paid")).toBeVisible();
});

test("the Network page shows events, and the proof holds against Horizon", async ({ page }) => {
  await page.goto("/#/network");
  await expect(page.getByText("Both alive")).toBeVisible();
  await button(page, "Last 7 days").click();
  await expect(page.getByTestId("feed").getByRole("listitem").first()).toBeVisible();

  // Every step of both versions. Some have no transaction, because no validator would take them.
  const steps: { expect: string; tx?: string }[] = [...proof.rows, ...proof.v2.rows];
  const sent = steps.filter((r) => r.tx !== undefined);
  await page.goto("/#/proof");
  await expect(page.locator("tbody tr")).toHaveCount(steps.length);
  await button(page, "Attacks").click();
  await expect(page.locator("tbody tr")).toHaveCount(steps.filter((r) => r.expect !== "ok").length);
  await expect(page.getByRole("cell", { name: "Refused: NonceUsed" }).first()).toBeVisible();
  await button(page, "Check them all now").click();
  await expect(page.getByText(`All ${sent.length} transactions ended on chain the way this table says.`)).toBeVisible();
});
