// Serve dev/site and save screenshots. Usage: node dev/shot.mjs outdir
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
const root = new URL("./site/", import.meta.url), out = process.argv[2] || "/tmp/shots";
const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", woff2: "font/woff2" };
const server = createServer(async (q, r) => {
  const p = q.url.split("?")[0].slice(1) || "index.html";
  try { const body = await readFile(new URL(p, root)); r.writeHead(200, { "content-type": types[p.split(".").pop()] || "application/octet-stream" }); r.end(body); }
  catch { r.writeHead(404); r.end(); }
}).listen(8765);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
for (const [name, w, h] of [["wide", 1440, 900], ["phone", 390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on("console", (m) => m.type() === "error" && console.log(name, "console:", m.text()));
  page.on("pageerror", (e) => console.log(name, "error:", e.message));
  await page.goto("http://localhost:8765/");
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${out}/${name}-queue.png` });
  await page.click(".row");
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${out}/${name}-pick.png` });
  await page.click("#tab-audit");
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${out}/${name}-audit.png` });
  await page.click("#tab-proof");
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${name}-proof.png` });
  await page.close();
}
await browser.close();
server.close();
