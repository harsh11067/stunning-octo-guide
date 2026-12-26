/**
 * Records the demo video from the real app on testnet. Nothing in it is
 * staged: waiting is cut out, and every cut says so. Needs the built app on
 * APP_URL, Chromium in CHROMIUM_PATH, ffmpeg in FFMPEG and the built
 * qs-verify in QS_VERIFY. The terminal on screen shows what that program has
 * really printed for the request on the page.
 *
 *   npm run app:build && npx vite preview app &
 *   APP_URL=http://127.0.0.1:4173 tsx scripts/record-demo.ts out.mp4
 *
 * With SHOTS=folder it also takes the README's screenshots on the way.
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Locator, chromium } from "@playwright/test";

const out = process.argv[2] ?? "demo.mp4";
const url = process.env.APP_URL ?? "http://127.0.0.1:4173";
const FPS = 20;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--disable-3d-apis", "--hide-scrollbars", "--force-device-scale-factor=1.5"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
page.setDefaultTimeout(180_000);

const encoder = spawn(process.env.FFMPEG ?? "ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-r", `${FPS}`, "-i", "-", "-vf", "scale=1920:1080:flags=lanczos", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
let latest: Buffer | undefined;
let rolling = false;
let frames = 0;
const cast = await page.context().newCDPSession(page);
cast.on("Page.screencastFrame", (f) => {
  latest = Buffer.from(f.data, "base64");
  void cast.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});
await cast.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080 });
let due = performance.now();
const clock = setInterval(() => {
  // Catches up after a slow moment, so that a second stays a second.
  for (; due <= performance.now(); due += 1_000 / FPS)
    if (rolling && latest) {
      encoder.stdin.write(latest);
      frames++;
    }
}, 1_000 / FPS);

const wait = (s: number) => page.waitForTimeout(s * 1_000);
const overlay = () =>
  page.evaluate(() => {
    if (document.getElementById("rec-css")) return;
    const css = document.createElement("style");
    css.id = "rec-css";
    css.textContent = `
      #rec-say { position: fixed; left: 50%; bottom: 22px; z-index: 99; width: max-content; max-width: 1080px; transform: translateX(-50%); padding: 14px 26px; border-radius: 14px; background: rgba(8,6,20,.93); border: 1px solid rgba(214,200,255,.4); color: #fff; font: 500 21px/1.4 var(--sans); text-align: center; text-wrap: balance; transition: opacity .25s; pointer-events: none }
      #rec-say:empty { opacity: 0 }
      #rec-card { position: fixed; inset: 0; z-index: 100; display: grid; place-content: center; gap: 18px; text-align: center; background: linear-gradient(rgba(8,6,20,.62), rgba(8,6,20,.82)), url(/scene/hero.webp) center/cover; opacity: 0; transition: opacity .5s; pointer-events: none; color: #fff }
      #rec-card b { font: 400 84px/1.02 var(--serif); letter-spacing: -.025em } #rec-card span { font: 500 26px/1.5 var(--sans); color: #e4dbf8; max-width: 900px; margin: auto }
      #rec-term { position: fixed; right: 28px; top: 92px; z-index: 98; width: 760px; max-height: 520px; overflow: hidden; margin: 0; padding: 40px 22px 18px; border-radius: 14px; background: #07060f; border: 1px solid #6f62a8; box-shadow: 0 24px 80px #000; color: #e9e4ff; font: 500 14.5px/1.5 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: none }
      #rec-term::before { content: "a separate program: qs-verify"; position: absolute; left: 22px; top: 12px; color: #ffcf8a; font-size: 13px }
      #rec-dot { position: fixed; left: 0; top: 0; z-index: 101; width: 26px; height: 26px; margin: -13px; border-radius: 50%; background: rgba(255,207,138,.4); border: 2px solid #ffcf8a; transition: transform .55s cubic-bezier(.3,.8,.3,1), box-shadow .2s; transform: translate(1100px, 640px); pointer-events: none }`;
    document.head.append(css);
    for (const id of ["rec-say", "rec-card", "rec-dot"]) document.body.append(Object.assign(document.createElement("div"), { id, ariaHidden: "true" }));
  });
const say = (text: string) => page.evaluate((t) => void (document.getElementById("rec-say")!.textContent = t), text);
const card = async (title: string, text: string, s: number) => {
  await page.evaluate(([t, x]) => {
    const c = document.getElementById("rec-card")!;
    c.replaceChildren(Object.assign(document.createElement("b"), { textContent: t }), Object.assign(document.createElement("span"), { textContent: x }));
    c.style.opacity = "1";
    document.getElementById("rec-dot")!.style.opacity = "0";
  }, [title, text] as const);
  await wait(s);
};
/** What the separate program printed, or nothing to take the terminal away. */
const terminal = (text?: string) =>
  page.evaluate((t) => {
    document.getElementById("rec-term")?.remove();
    if (t) document.body.append(Object.assign(document.createElement("pre"), { id: "rec-term", textContent: t }));
  }, text);
const key = join(mkdtempSync(join(tmpdir(), "qs-")), "key");
const verifier = (input: string | undefined, ...args: string[]) =>
  execFileSync(process.env.QS_VERIFY ?? "qs-verify", [...args, "--key", key], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
const uncover = () =>
  page.evaluate(() => {
    document.getElementById("rec-card")!.style.opacity = "0";
    document.getElementById("rec-dot")!.style.opacity = "1";
  });
const show = async (l: Locator, block: "center" | "start" = "center") => {
  await l.evaluate((e, b) => {
    (e as HTMLElement).style.scrollMarginTop = "110px"; // the menu stays on top
    e.scrollIntoView({ behavior: "smooth", block: b });
  }, block);
  await wait(0.7);
};
const click = async (l: Locator) => {
  await l.waitFor();
  await show(l);
  const box = (await l.boundingBox())!;
  await page.evaluate(([x, y]) => void (document.getElementById("rec-dot")!.style.transform = `translate(${x}px, ${y}px)`), [box.x + box.width / 2, box.y + box.height / 2] as const);
  await wait(0.6);
  await l.click();
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const open = (name: string) => click(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }));
/** A picture without captions, taken while the film pauses. */
const shot = async (name: string) => {
  if (!process.env.SHOTS) return;
  const was = rolling;
  rolling = false;
  const hide = (v: string) => page.evaluate((x) => ["rec-say", "rec-dot"].forEach((id) => (document.getElementById(id)!.style.visibility = x)), v);
  await hide("hidden");
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.jpg`, type: "jpeg", quality: 84 });
  await hide("visible");
  await wait(0.3);
  rolling = was;
};
/** Leaves out the wait for the network, and says so. */
const cut = async (until: () => Promise<unknown>, note: string) => {
  await wait(1.2);
  const from = Date.now();
  rolling = false;
  await until();
  const waited = Math.round((Date.now() - from) / 1_000);
  await say(waited > 1 ? `${note} (${waited} s of waiting cut)` : note);
  await wait(0.4);
  rolling = true;
};

await page.goto(url);
await page.waitForTimeout(2_500);
await overlay();
await card("QuantaSwitch", "Post-quantum accounts for Stellar. Every step is a real transaction on testnet.", 0.8);
rolling = true;
await wait(3.4);
await uncover();
await say("Your Stellar address is your Ed25519 public key. A large quantum computer could turn it into your secret key.");
await wait(5.5);

await open("Radar");
await say("On Mainnet, 49.1 billion XLM are guarded by Ed25519 alone. We counted every account.");
await wait(1);
await show(page.getByRole("heading", { name: /49/ }).or(page.getByText("49.1", { exact: false })).first());
await wait(4.5);
await shot("radar");

await click(page.getByRole("link", { name: "My account" }));
await say("The answer: tie your account to a post-quantum key today, before you need it.");
await click(button("Create a test account"));
await cut(() => button("Continue to Genesis").waitFor(), "A new test account.");
await click(button("Continue to Genesis"));
await click(page.getByRole("radio", { name: /A password/ }));
await page.getByLabel("Password", { exact: true }).fill("correct horse battery");
await page.getByLabel("The same password again").fill("correct horse battery");
await click(button("Create my keys"));
await cut(() => page.getByTestId("words").waitFor(), "An Ed25519 key, an ML-DSA key, and 24 words for the day lattices break too.");
await show(page.getByTestId("words"));
await wait(3.5);
const words = await page.getByTestId("words").locator("li").allTextContents();
await click(button("I wrote them down"));
for (const field of await page.getByLabel(/^Word \d+$/).all()) await field.fill(words[Number((await page.locator(`label[for="${await field.getAttribute("id")}"]`).textContent())!.slice(5)) - 1]!);
await click(button("Continue to Arm"));
await click(button("Arm my account"));
await cut(() => button("Move everything").waitFor(), "Armed: the contract now holds the hash of the ML-DSA key.");
await click(button("Move everything"));
await cut(() => page.getByTestId("risk").waitFor(), "The money is in.");
await click(page.getByRole("tab", { name: "Attack" }));
const takeover = page.getByTestId("attack-takeover");
await say("Now attack it with its own Ed25519 key: replace the owner's key.");
await click(takeover.getByRole("button", { name: "Attack" }));
await cut(() => takeover.getByText("Refused.").waitFor(), "Refused on chain. The old key alone can't change anything.");
await show(takeover);
await wait(3.2);

await open("Lab");
await say("Most stolen money leaves with a valid signature. We rebuilt twelve thefts on testnet: 5,340 XLM gone without our shield, 42 with it.");
await wait(6);
await shot("lab");
await page.evaluate(() => void (location.hash = "#/lab/coincheck"));
await say("Coincheck, 2018: one key, one hot wallet. Let's do it again, right now.");
await wait(1);
await click(button("Run it now"));
await cut(() => page.getByTestId("side-shielded").getByText("XLM stolen").waitFor(), "The ordinary account is empty. The shielded one lost nothing, with nobody watching.");
await show(page.getByTestId("side-shielded"), "start");
await wait(6);

await page.evaluate(() => void (location.hash = "#/shield"));
await say("Bybit's signers saw a harmless payment and signed a theft. So a second program reads what you really sign. In real life it belongs on another device.");
const printed = verifier(undefined, "keygen");
await page.getByLabel("What keygen has printed").fill(printed);
await show(page.getByTestId("handoff"), "start");
await wait(3);
await click(button("Build the account"));
await cut(() => page.locator('button:text-is("Sign as the owner"):enabled').waitFor(), "This page lies on purpose. It shows a payment of 50 XLM to Alice.");
await show(page.locator(".screen"));
await wait(3);
await click(button("Sign as the owner"));
const request = page.getByTestId("request");
await request.waitFor();
await terminal(`$ qs-verify inspect request.txt\n\n${verifier(await request.inputValue(), "inspect").trim()}`);
await say("The program decodes the request itself. It is 900 XLM, to somebody who isn't Alice.");
await wait(7);
await shot("shield");
await terminal();
await click(button("Send it without asking"));
await cut(() => page.getByText("The verifier hasn't agreed to this.").waitFor(), "And without its signature the account refuses, although the owner's key has signed.");
await show(page.getByText("The verifier hasn't agreed to this."));
await wait(4);

await open("Rescue");
await say("What if a thief already has your key, and nobody is watching? Turn on two-key mode.");
await show(page.getByTestId("heist"), "start");
await click(button("Two keys for strangers"));
await click(button("Hand over the key"));
const heist = page.getByTestId("heist");
await cut(() => page.getByTestId("countdown").waitFor(), "The thief may take nothing at once, so they queue all 1,000 XLM.");
await show(heist, "start");
await wait(4);
await shot("rescue");
await say("No watchtower runs. The owner does nothing. The wait runs out …");
await cut(() => page.getByText("You kept 1,000 of 1,000 XLM.").waitFor(), "… and the money still can't leave, because only one key wants it to.");
await show(page.getByText("You kept 1,000 of 1,000 XLM."));
await wait(5);

await open("Lifeboat");
await say("Ordinary G… accounts can't have a second key yet. The Lifeboat gives them a way out.");
await click(button("Put someone to sleep"));
const voyage = page.getByTestId("voyage");
await cut(() => button("Break Ed25519").waitFor(), "The owner signed once, and is now asleep.");
await click(button("Try to move it now"));
await cut(() => voyage.getByText("Refused.").waitFor(), "While nothing is wrong, the contract refuses everybody.");
await wait(2.8);
await say("Then Ed25519 breaks. Here it is a simulation: this canary's key is public.");
await click(button("Break Ed25519"));
await cut(() => button("Carry it to the haven").waitFor(), "The canary has tripped.");
await click(button("Carry it to the haven"));
await cut(() => page.getByText("XLM are safe,").waitFor(), "A stranger carried more than 9,900 XLM to a post-quantum account. The owner is still asleep.");
await show(voyage, "start");
await wait(5);
await shot("lifeboat");

await open("Proof");
await say("Every claim is a transaction. This page checks them again from your browser, and so does npm run verify.");
await wait(1);
await click(button("Check them all now"));
await wait(5);
await shot("proof");
await say("");
await card("Commit today. Switch at Q-Day.", "github.com/harsh11067/stunning-octo-guide · Testnet only, not audited", 4.5);
rolling = false;
clearInterval(clock);
encoder.stdin.end();
await once(encoder, "exit");
await browser.close();
console.log(`${out}: ${(frames / FPS).toFixed(0)} seconds`);
