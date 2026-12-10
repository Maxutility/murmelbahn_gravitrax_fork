// Saves what a print page draws, to look at it without a printer:
// every step picture as a JPEG, each printed step section as a PNG as it
// prints, and the whole page as a US Letter PDF, with which steps landed on
// which PDF page.
//
// Needs the app running (dev.ps1 or `npm run dev`). Usage:
//   node scripts/snap-print.mjs <print page URL> <output folder> [steps...]
// e.g.
//   node scripts/snap-print.mjs "http://localhost:5173/course/GDZJZA3J3T/print?pp=1" out 1 2 5
// With no steps given, every step is saved. Chrome comes from CHROME_PATH.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';

const [url, out, ...wanted] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: node scripts/snap-print.mjs <print page URL> <output folder> [steps...]');
  process.exit(2);
}
const CHROME =
  process.env.CHROME_PATH ??
  (process.platform === 'win32'
    ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : '/opt/google/chrome/chrome');
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
await page.setViewport({ width: 1100, height: 1400 });
await page.goto(url, { waitUntil: 'load' });
// The print button is enabled once every picture is drawn.
await page.waitForFunction(
  () => {
    const b = document.querySelector('.controls button');
    return b && !b.disabled;
  },
  { timeout: 300000 }
);

const titles = await page.$$eval('.print-step h2', (els) =>
  els.map((h) => h.textContent.replace(/\s+/g, ' ').trim())
);
const pictures = await page.$$eval('.picture img', (els) => els.map((i) => i.getAttribute('src')));
const steps = wanted.length ? wanted.map(Number) : titles.map((_, i) => i + 1);
for (const n of steps) {
  const data = pictures[n - 1];
  if (data) writeFileSync(join(out, `step-${n}.jpg`), Buffer.from(data.split(',')[1], 'base64'));
}

// The PDF, and the steps on each of its pages.
const pdf = Buffer.from(await page.pdf({ preferCSSPageSize: true }));
writeFileSync(join(out, 'print.pdf'), pdf);
const text = pdf.toString('latin1');
const pages = (text.match(/\/Type\s*\/Page[^s]/g) ?? []).length;

// Step sections as they print.
await page.emulateMediaType('print');
const sections = await page.$$('.print-step');
for (const n of steps) await sections[n - 1]?.screenshot({ path: join(out, `section-${n}.png`) });

console.log(titles.join('\n'));
console.log(`${titles.length} steps, ${pages} PDF pages, saved in ${out}`);
if (errors.length) console.log('console errors:', JSON.stringify(errors));
await browser.close();
