// Optional smoke test using an installed Chrome. All participant requests stop at a local fixture.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "playwright-core";
import { publicDelivery } from "./editor/delivery.mjs";

const { critical } = JSON.parse(readFileSync(new URL("./dist/manifest.json", import.meta.url)));
const allowed = new Set(["/", ...critical.map((file) => "/" + file)]);

async function fixture(t, login) {
  const deliver = publicDelivery(login);
  const transfers = [];
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0];
    res.setHeader("Cache-Control", "no-store");
    if (path.startsWith("/local/")) {
      // A hanging session check for the form, a hard outage for public playback.
      if (login) return;
      res.writeHead(503, { "Content-Type": "application/json" });
      return res.end("{}");
    }
    res.once("finish", () => transfers.push({ path, bytes: Number(res.getHeader("Content-Length") ?? 0) }));
    // A real player request will raise a CSP event instead of contacting the media provider.
    res.setHeader("Content-Security-Policy", "frame-src 'none'; media-src 'self' data: blob:");
    deliver(req, res, path);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return { origin: "http://127.0.0.1:" + server.address().port, transfers };
}

for (const [mode, width, height] of [["calendar", 1440, 960], ["calendar", 390, 844], ["email", 390, 844]]) {
  test(mode + " " + width + "px, холодный и повторный старт без API", async (t) => {
    const login = mode === "email";
    const { origin, transfers } = await fixture(t, login);
    const browser = await chromium.launch({
      ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" }),
      args: ["--mute-audio", "--disable-background-networking"],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: width > 800 ? "no-preference" : "reduce",
    });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.blocked = [];
      document.addEventListener("securitypolicyviolation", (e) => window.blocked.push(e.effectiveDirective));
    });
    for (const visit of ["cold", "warm"]) {
      transfers.length = 0;
      await page.goto(origin + "/?" + visit);
      await page.locator(login ? '.loginForm input[type="email"]' : "button.vplay").waitFor();
      await page.locator(".intro").waitFor({ state: "detached" });
      const ready = await page.evaluate(() => performance.now());
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode()));
      });
      // The email fixture deliberately leaves the session request open.
      if (!login) await page.waitForLoadState("networkidle");
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => window.blocked), []);
      assert.equal(await page.locator("iframe, video, audio").count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      for (const { path } of transfers) assert.ok(allowed.has(path), path);
      const bytes = transfers.reduce((sum, item) => sum + item.bytes, 0);
      t.diagnostic(visit + " " + bytes + " bytes, " + Math.round(ready) + " ms to controls (loopback)");
      assert.ok(bytes > 0 && bytes <= 250 * 1024);
      if (visit === "warm") assert.ok(transfers.every((item) => item.path === "/" || item.bytes === 0));
      if (visit === "cold" && process.env.MTS_TEST_SCREENSHOTS === "1") {
        await page.screenshot({ path: "../work/migration-vps/delivery-" + mode + "-" + width + ".png" });
      }
    }
    if (login) {
      const field = page.locator('.loginForm input[type="email"]');
      await field.fill("test@example.invalid");
      assert.equal(await field.inputValue(), "test@example.invalid");
      const city = page.getByRole("combobox", { name: "Город", exact: true });
      await city.fill("Казань");
      await page.getByRole("option", { name: /^Казань/ }).click();
      assert.equal(await city.inputValue(), "Казань");
      const terms = page.locator(".loginForm .terms");
      assert.deepEqual(await terms.getByRole("button").allTextContents(), [
        "согласие на\u00a0обработку персональных данных", "правила акции",
      ]);
    } else {
      await page.getByRole("button", { name: "Подключить видеоэфир" }).click();
      await page.waitForFunction(() => window.blocked.includes("frame-src"));
      await page.getByRole("button", { name: "Слушать эфир" }).click();
      await page.waitForFunction(() => window.blocked.includes("media-src"));
      if (width > 800) {
        await page.locator(".board").getByRole("button", { name: /^Окошко 7\./ }).click();
        await page.waitForFunction(() => document.querySelectorAll(".atlas path[d]").length === 8);
        await page.getByRole("button", { name: "Закрыть", exact: true }).click();
        await page.locator(".board").getByRole("button", { name: /^Окошко 5\./ }).click();
        for (const layer of [0, 1, 2]) await page.locator(".layer-" + layer + " button").first().click();
        await page.getByRole("button", { name: "Собрать джингл" }).click();
        await page.locator('audio[src^="blob:"]').waitFor();
        assert.equal(new Set(transfers.filter((r) => r.path.endsWith(".mp3")).map((r) => r.path)).size, 3);
      }
    }
    assert.deepEqual(errors, []);
  });
}
