/**
 * Draws the pictures for GitHub from the running app's own scene and fonts:
 * docs/assets/banner.jpg and docs/assets/social.jpg (1280 × 640, for the
 * repository's social preview).
 *   APP_URL=http://127.0.0.1:4173 tsx scripts/make-banner.ts
 */
import { chromium } from "@playwright/test";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--disable-3d-apis"] });
for (const [name, width, height, size] of [["banner", 1280, 420, 84], ["social", 1280, 640, 100]] as const) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: name === "banner" ? 2 : 1 });
  await page.goto(process.env.APP_URL ?? "http://127.0.0.1:4173");
  await page.waitForTimeout(1_500);
  await page.evaluate((px) => {
    document.body.innerHTML = `
      <div style="position:fixed;inset:0;background:url(/scene/hero.webp) 50% 34%/cover"></div>
      <div style="position:fixed;inset:0;background:linear-gradient(90deg,rgba(8,6,20,.94) 0%,rgba(8,6,20,.72) 42%,rgba(8,6,20,0) 78%)"></div>
      <div style="position:fixed;inset:0;padding:0 64px;display:flex;flex-direction:column;justify-content:center;gap:18px;color:#fff">
        <div style="display:flex;align-items:center;gap:22px"><img src="/favicon.svg" style="height:${px * 0.82}px"><span style="font:400 ${px}px/1 var(--serif);letter-spacing:-.025em">QuantaSwitch</span></div>
        <div style="font:500 27px/1.4 var(--sans);color:#e4dbf8;max-width:640px;text-wrap:balance">Post-quantum accounts for Stellar.<br>Commit today. Switch at Q-Day.</div>
      </div>`;
  }, size);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `docs/assets/${name}.jpg`, type: "jpeg", quality: 86 });
}
await browser.close();
