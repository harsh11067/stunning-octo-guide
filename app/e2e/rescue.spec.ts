import { type Page, expect, test } from "@playwright/test";

// Real thefts on testnet. Needs Friendbot and about two minutes.
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const at = (page: Page, place: string) => page.getByTestId(`at-${place}`).locator("b");

async function rob(page: Page) {
  await page.goto("/#/rescue");
  await button(page, "Hand over the key").click();
  await expect(page.getByTestId("heist")).toHaveAttribute("data-stage", "race", { timeout: 120_000 });
  await expect(at(page, "waiting")).toHaveText("900");
  await expect(at(page, "thief")).toHaveText("100");
  await expect(page.getByTestId("events")).toContainText("That much can't leave at once");
}

test("the owner is robbed, says so in time, and keeps the money", async ({ page }) => {
  await rob(page);
  await button(page, "It wasn't me").click();
  await expect(page.getByText("You kept 900 of 1,000 XLM.")).toBeVisible({ timeout: 90_000 });
  const events = page.getByTestId("events");
  await expect(events.getByText("Refused.")).toHaveCount(3);
  await expect(events).toContainText("An Ed25519 signature alone isn't enough for this.");
  await button(page, "Move the rest to the haven").click();
  await expect(at(page, "haven")).toHaveText("900");
  await expect(at(page, "account")).toHaveText("0");
});

test("with two keys nobody has to watch, and a thief gets nothing at all", async ({ page }) => {
  await page.goto("/#/rescue");
  await button(page, "Two keys for strangers").click();
  await button(page, "Hand over the key").click();
  await expect(page.getByTestId("heist")).toHaveAttribute("data-stage", "race", { timeout: 120_000 });
  await expect(at(page, "waiting")).toHaveText("1,000");
  await expect(at(page, "thief")).toHaveText("0");
  // And now nobody does anything.
  await expect(page.getByText("You kept 1,000 of 1,000 XLM.")).toBeVisible({ timeout: 150_000 });
  await expect(page.getByTestId("events")).toContainText("Two different keys have to want this payment");
});

test("an ordinary account is saved by a stranger while its owner sleeps", async ({ page }) => {
  await page.goto("/#/lifeboat");
  const voyage = page.getByTestId("voyage");
  await button(page, "Put someone to sleep").click();
  await expect(voyage).toHaveAttribute("data-stage", "calm", { timeout: 120_000 });
  await button(page, "Try to move it now").click();
  await expect(voyage).toContainText("so the money stays where it is", { timeout: 60_000 });
  await button(page, "Break Ed25519").click();
  await button(page, "Carry it to the haven").click({ timeout: 60_000 });
  await expect(voyage).toHaveAttribute("data-stage", "saved", { timeout: 60_000 });
  await expect(page.getByTestId("in-owner").locator("b")).toHaveText(/^1\.5$/);
  await expect(page.getByTestId("in-haven").locator("b")).toHaveText(/^9,9\d\d\./);
  await expect(page.getByTestId("in-reward").locator("b")).toHaveText(/^49\./);
});

test("a guardian only buys time, and nobody else says a word", async ({ page }) => {
  await rob(page);
  await expect(page.getByTestId("countdown")).toHaveText(/^0:0\d$/, { timeout: 90_000 });
  await button(page, "Ask a guardian").click();
  await expect(page.getByText("The account is frozen. Money can only go to its haven.")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("The freeze ran out before anybody called the payment off.")).toBeVisible({ timeout: 90_000 });
  await expect(at(page, "thief")).toHaveText("1,000");
});

test("an account's stage, limits and queue are read from the chain", async ({ page }) => {
  await page.goto("/#/rescue");
  const panel = page.getByTestId("inspect");
  await expect(panel.getByText("Can leave at once")).toBeVisible();
  await expect(panel.getByText("so it can never reach the last stage")).toBeVisible();
  await page.getByLabel("Account address").fill("CC45MX6FIAD55IMHJ77YY5U2TPN3FS5V5ZCRHVGCICZMPS4EDKJ7BFEC");
  await button(page, "Look at it").click();
  await expect(panel.getByText("This isn't an account of the second version.")).toBeVisible();
});

test("the bad release is judged by one's own rules, and its report is the one on chain", async ({ page }) => {
  await page.goto("/#/releases");
  // Read from the accounts themselves, now.
  await expect(page.getByTestId("runs-A")).toHaveText("3.0.0");
  await expect(page.getByTestId("runs-B")).toHaveText("3.0.0");
  await expect(page.getByTestId("runs-C")).toHaveText("2.0.0");
  await expect(page.getByTestId("opened")).toHaveText("98");
  await expect(page.getByText("The council claimed 0.")).toBeVisible();
  await button(page, "Check the files against the chain").click();
  await expect(page.getByText("have the hashes that are on chain")).toBeVisible();
  await button(page, "3.0.0, the good one").click();
  await expect(page.getByTestId("opened")).toHaveText("0");

  // A council that lies gets past a rule that trusts its word, but not past an auditor.
  const [good, bad] = [page.getByTestId("verdict-3.0.0"), page.getByTestId("verdict-3.1.0-drill")];
  await expect(bad).toContainText("you follow.");
  await page.getByLabel("An auditor I chose must have approved it").check();
  await expect(bad).toContainText("you stay.");
  await expect(good).toContainText("you follow.");
  await page.getByLabel("Notice I want").fill("30");
  await expect(good).toContainText("you stay.");
});

test("a dormancy plan is refused too early, and pays after the silence", async ({ page }) => {
  await page.goto("/#/recovery");
  await button(page, "Try it in a minute").click();
  const will = page.getByTestId("will");
  await expect(will).toHaveAttribute("data-state", "waiting", { timeout: 60_000 });
  await button(page, "Try it too early").click();
  await expect(page.getByText("the owner hasn't been silent for long enough")).toBeVisible({ timeout: 30_000 });
  await button(page, "Send it").click({ timeout: 90_000 });
  await expect(will).toHaveAttribute("data-state", "paid", { timeout: 60_000 });
});

test("the owner sleeps through it, and the Sentinel saves the money", async ({ page }) => {
  test.setTimeout(300_000);
  await rob(page);
  await button(page, "Sleep through it").click();
  const events = page.getByTestId("events");
  await expect(events).toContainText("Froze the account for a day", { timeout: 60_000 });
  await expect(page.getByRole("list", { name: "Messages from the Sentinel" })).toContainText("moving over half of its XLM");
  await expect(events).toContainText("everything is in your haven now", { timeout: 90_000 });
  await expect(page.getByText("And you never woke up.")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("You kept 900 of 1,000 XLM.")).toBeVisible();
  await expect(at(page, "haven")).toHaveText("900");
  await expect(at(page, "thief")).toHaveText("100");
});
