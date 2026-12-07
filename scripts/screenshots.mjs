import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const base = process.env.TRIP_URL ?? "http://127.0.0.1:4173/";
const outDir = new URL("../docs/screenshots/", import.meta.url);

await mkdir(outDir, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? "/usr/local/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errors = [];
page.on("pageerror", (err) => errors.push(String(err)));

function pathFor(name) {
  return new URL(name, outDir).pathname;
}

async function shot(name) {
  await page.screenshot({ path: pathFor(name) });
  console.log("shot", name);
}

async function scrollTo(selector) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`missing ${sel}`);
    const y = el.getBoundingClientRect().top + window.scrollY - 132;
    window.scrollTo(0, Math.max(0, y));
  }, selector);
  await new Promise((resolve) => setTimeout(resolve, 120));
}

try {
  await page.goto(base, { waitUntil: "networkidle0" });
  await page.waitForSelector("#trip-strip");
  const title = await page.$eval("h1", (el) => el.textContent ?? "");
  if (!title.includes("Cybertruck")) throw new Error(`unexpected title ${title}`);

  const strip = await page.$$eval(".strip-day", (els) => els.map((el) => el.className));
  if (strip.length !== 6) throw new Error(`expected 6 days, saw ${strip.length}`);
  if (!strip[0].includes("tone-warn")) throw new Error(`Wednesday should be a watch: ${strip[0]}`);
  if (!strip[1].includes("tone-ok")) throw new Error(`Thursday A×B should be clear: ${strip[1]}`);
  console.log("strip", strip.map((c) => c.match(/tone-\w+/)?.[0]).join(" "));

  await shot("trip-strip.png");

  await page.click("[data-testid='strip-THU']");
  await page.waitForFunction(() => document.querySelector("#day-card h2")?.textContent === "Thursday");
  const deltas = await page.$$eval(".delta", (els) => els.map((el) => el.textContent ?? ""));
  if (!deltas.some((text) => text.includes("Thursday becomes"))) {
    throw new Error(`Thursday deltas missing downstream hours: ${deltas.join(" | ")}`);
  }
  console.log("thu deltas", deltas);
  await scrollTo("#day-card");
  await shot("day-card.png");

  await page.click("[data-testid='option-C']");
  await page.waitForSelector("[data-severity='fail']");
  const fail = await page.$eval("[data-severity='fail']", (el) => el.innerText);
  if (!/8\.53/.test(fail) || !/second hotel is too far/.test(fail)) {
    throw new Error(`Colonial Heights flag was ${fail}`);
  }
  await page.click("[data-testid='option-B']");
  await page.waitForFunction(() => !document.querySelector("[data-severity='fail']"));

  const before = await page.$eval("[data-testid='arrival-THU']", (el) => el.textContent);
  await page.$eval("#florence", (el) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    setter?.call(el, "150");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(
    (previous) => document.querySelector("[data-testid='arrival-THU']")?.textContent !== previous,
    {},
    before,
  );
  console.log("florence moved arrival", before, "->", await page.$eval("[data-testid='arrival-THU']", (el) => el.textContent));

  await page.reload({ waitUntil: "networkidle0" });
  const kept = await page.$eval("#florence", (el) => el.value);
  if (kept !== "150") throw new Error(`florence was not saved, saw ${kept}`);
  await page.click(".reset");
  await page.waitForFunction(() => document.querySelector("#florence")?.value === "90");

  await page.click("[data-testid='strip-FRI']");
  await page.waitForFunction(() => document.querySelector("#day-card h2")?.textContent === "Friday");
  const note = await page.$eval("#day-card .callout", (el) => el.textContent ?? "");
  if (!/I-287/.test(note) || !/\+14 mi/.test(note)) throw new Error(`bypass note missing: ${note}`);
  await scrollTo("#day-card");
  await shot("friday-bypass.png");

  await page.click("[data-testid='strip-WED']");
  await scrollTo("#dashboard");
  const flag = await page.$eval(".flags button", (el) => el.innerText);
  if (!/Nash/.test(flag)) throw new Error(`expected the dog-stop flag, saw ${flag}`);
  await shot("dashboard.png");
  await page.click(".flags button");
  await page.waitForFunction(() => document.querySelector("#day-card h2")?.textContent === "Wednesday");
  await scrollTo("#day-card");
  const jumped = await page.$eval("#day-card h2", (el) => el.textContent);
  if (jumped !== "Wednesday") throw new Error(`flag did not open Wednesday, saw ${jumped}`);

  const sw = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return reg.active?.scriptURL ?? "";
  });
  if (!sw.endsWith("/sw.js")) throw new Error(`service worker not active: ${sw}`);
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  const offlineTitle = await page.$eval("h1", (el) => el.textContent ?? "");
  if (!offlineTitle.includes("Cybertruck")) throw new Error(`offline reload failed: ${offlineTitle}`);
  const offlineDays = await page.$$eval(".strip-day", (els) => els.length);
  if (offlineDays !== 6) throw new Error("offline page lost the trip strip");
  console.log("offline reload ok via", sw);

  if (errors.length) throw new Error(errors.join("\n"));
  console.log("ALL CHECKS PASSED");
} finally {
  await browser.close();
}
