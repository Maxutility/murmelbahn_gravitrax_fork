// Browser smoke tests for the main pages. Renders pages with the built
// SvelteKit server against fixture API answers, opens them in Chrome and
// asserts on what a visitor sees. Run `npm run build` first, then `npm run e2e`.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const FE = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(FE, 'e2e', 'fixtures');
const CLIENT = join(FE, 'build', 'client');
const CHROME = process.env.CHROME_PATH ?? '/opt/google/chrome/chrome';

const fixture = (name) => readFileSync(join(FIXTURES, name), 'utf8');
const sets = Object.fromEntries(
  readdirSync(join(FE, '..', 'data', 'sets'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const set = JSON.parse(readFileSync(join(FE, '..', 'data', 'sets', f), 'utf8'));
      return [set.id, set];
    })
);
const scenes = { TESTFINISH: fixture('finish.scene.json'), TESTLOSTMB: fixture('lost.scene.json') };

/** The backend's answer for an API path, or null for 404. */
function apiAnswer(path) {
  const course = path.match(/^\/api\/course\/([^/]+)\/(\w+)/);
  if (course) {
    const [, code, what] = course;
    if (!scenes[code]) return null;
    if (what === 'scene') return scenes[code];
    if (what === 'bom') return fixture('course.bom.json');
    if (what === 'dump') {
      const title = JSON.parse(scenes[code]).title;
      return JSON.stringify({
        header: { version: 'SkyTrax' },
        course: { meta_data: { title, creation_timestamp: 0 } }
      });
    }
    return null;
  }
  if (path.startsWith('/api/courses/index')) return fixture('index.json');
  if (path.startsWith('/api/set/list')) return JSON.stringify(sets);
  if (path.startsWith('/api/generate/placeable')) return fixture('placeable.json');
  if (path.startsWith('/api/generate')) return fixture('generate.json');
  return null;
}

// Server-side rendering: the built server fetches the backend through
// INTERNAL_API, answered here from the fixtures.
process.env.INTERNAL_API = 'http://backend.test';
process.env.FEATURED_COURSE = 'TESTFINISH';
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  if (!url.startsWith('http://backend.test')) return realFetch(input, init);
  const body = apiAnswer(new URL(url).pathname);
  return body === null
    ? new Response('not found', { status: 404 })
    : new Response(body, { headers: { 'content-type': 'application/json' } });
};

// adapter-node bundles build/server into hashed chunks, so load SvelteKit's own server output.
const { Server } = await import(
  pathToFileURL(join(FE, '.svelte-kit', 'output', 'server', 'index.js')).href
);
const { manifest } = await import(
  pathToFileURL(join(FE, '.svelte-kit', 'output', 'server', 'manifest.js')).href
);
const server = new Server(manifest);
await server.init({ env: process.env });

const rendered = [];

/** Renders a route to a file whose relative asset paths resolve under build/client. */
async function render(route, name, headers = {}) {
  const res = await server.respond(new Request(`http://localhost${route}`, { headers }), {
    getClientAddress: () => '127.0.0.1'
  });
  if (res.status !== 200) throw new Error(`${route} rendered with status ${res.status}`);
  const depth = route.split('?')[0].split('/').filter(Boolean).length;
  // The page asks for assets relative to its own path, so it is placed at the
  // same depth below build/client.
  const dir =
    depth <= 1
      ? CLIENT
      : join(CLIENT, ...route.split('?')[0].split('/').filter(Boolean).slice(0, -1));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `e2e-${name}.html`);
  writeFileSync(file, await res.text());
  rendered.push(file);
  return file;
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  pipe: true,
  args: [
    '--no-sandbox',
    '--ozone-platform=headless',
    '--use-angle=swiftshader',
    '--use-gl=angle',
    '--enable-unsafe-swiftshader',
    '--allow-file-access-from-files'
  ]
});

const failures = [];
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  ok    ${name}`);
  } else {
    failures.push(`${name}${detail ? `: ${detail}` : ''}`);
    console.log(`  FAIL  ${name}${detail ? `: ${detail}` : ''}`);
  }
}

const INVENTORY = JSON.stringify({ version: 1, sets: { starter_xxl: 2 }, corrections: {} });

/** Opens a rendered page in Chrome with client-side API calls answered from the fixtures. */
async function open(file, { width = 1440, height = 900, inventory = false, query = '' } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    // On Windows, "/api/..." from a file page resolves to "/C:/api/...".
    const path = url.pathname.replace(/^\/[A-Za-z]:/, '');
    if (url.protocol === 'file:' && path.startsWith('/api/')) {
      const body = apiAnswer(path);
      req.respond(
        body === null
          ? { status: 404, body: 'not found' }
          : { status: 200, contentType: 'application/json', body }
      );
    } else {
      req.continue();
    }
  });
  if (inventory) {
    await page.evaluateOnNewDocument(
      (inv) => localStorage.setItem('murmelbahn.inventory', inv),
      INVENTORY
    );
  }
  await page.setViewport({ width, height });
  await page.goto(`${pathToFileURL(file).href}${query}`, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 1500));
  return { page, errors };
}

/** Whether the element's pixels on screen show more than a flat colour. */
async function drawn(page, selector) {
  const el = await page.$(selector);
  if (!el) return false;
  const shot = await el.screenshot({ encoding: 'base64' });
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const colours = new Set();
    for (let i = 0; i < px.length; i += 4 * 97)
      colours.add(`${px[i] >> 3},${px[i + 1] >> 3},${px[i + 2] >> 3}`);
    return colours.size > 20;
  }, shot);
}

const overflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const text = (page, selector) =>
  page.evaluate(
    (s) => document.querySelector(s)?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    selector
  );

async function bothWidths(name, file, options, checks) {
  for (const width of [1440, 390]) {
    const { page, errors } = await open(file, {
      ...options,
      width,
      height: width > 600 ? 900 : 844
    });
    await checks(page, width);
    check(`${name} @${width}: no horizontal scroll`, (await overflow(page)) <= 0);
    check(
      `${name} @${width}: no console errors`,
      errors.length === 0,
      errors.slice(0, 3).join(' | ')
    );
    await page.close();
  }
}

console.log('home');
await bothWidths('home', await render('/', 'home'), {}, async (page, width) => {
  if (width === 1440) check('home: hero model is drawn', await drawn(page, '.home-hero canvas'));
});

console.log('course where the marble finishes');
await bothWidths(
  'course finish',
  await render('/course/TESTFINISH', 'finish'),
  {},
  async (page, width) => {
    if (width !== 1440) return;
    const status = await text(page, '.route-status');
    check(
      'course finish: status line',
      /reach(es)? the finish in our simulation/.test(status),
      status
    );
    check('course finish: marble list', (await page.$('.marbles li')) !== null);
    check('course finish: model is drawn', await drawn(page, '.course-view canvas'));
  }
);

console.log('course where a marble is lost');
await bothWidths(
  'course lost',
  await render('/course/TESTLOSTMB', 'lost'),
  {},
  async (page, width) => {
    if (width !== 1440) return;
    const marbles = await text(page, '.marbles');
    check(
      'course lost: lost wording',
      /our simulation loses this marble/.test(marbles),
      marbles.slice(0, 160)
    );
  }
);

console.log('German');
{
  const de = { cookie: 'lang=de' };
  await bothWidths('home de', await render('/', 'home-de', de), {}, async (page, width) => {
    if (width !== 1440) return;
    const lang = await page.evaluate(() => document.documentElement.lang);
    check('home de: html lang is de', lang === 'de', lang);
    const h1 = await text(page, 'h1');
    check('home de: German headline', /GraviTrax-Bahn nachschlagen/.test(h1), h1);
    const nav = await text(page, 'header nav');
    check('home de: German navigation', /Was kann ich bauen\?/.test(nav), nav.slice(0, 120));
  });
  await bothWidths(
    'course de',
    await render('/course/TESTFINISH', 'finish-de', de),
    {},
    async (page, width) => {
      if (width !== 1440) return;
      const status = await text(page, '.route-status');
      check('course de: German status line', /In unserer Simulation/.test(status), status);
      const steps = await text(page, '#build');
      check('course de: German build steps', /Schritt 1 von/.test(steps), steps.slice(0, 120));
    }
  );
  const accept = await render('/', 'home-accept', { 'accept-language': 'de-DE,de;q=0.9' });
  const html = readFileSync(accept, 'utf8');
  check('Accept-Language de renders German', html.includes('<html lang="de"'));
}

console.log('build steps');
{
  const file = await render('/course/TESTFINISH', 'steps');
  const { page, errors } = await open(file, { width: 390, height: 844 });
  await page.evaluate(() => document.getElementById('build')?.scrollIntoView());
  await new Promise((r) => setTimeout(r, 2500));
  check('build steps @390: step 1 model is drawn', await drawn(page, '.build .stage canvas'));
  const before = await text(page, '.build .count');
  await page.click('.build .nav .next');
  await new Promise((r) => setTimeout(r, 500));
  const after = await text(page, '.build .count');
  check(
    'build steps: next changes the step',
    before !== after && /Step 2 of/.test(after),
    `${before} -> ${after}`
  );
  check('build steps: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.close();
}

/** Waits until the print button is enabled, which it is once every picture is drawn. */
const waitForPictures = (page) =>
  page
    .waitForFunction(
      () => {
        const b = document.querySelector('.controls button');
        return b && !b.disabled;
      },
      { timeout: 60000 }
    )
    .catch(() => {});

/** How many step pictures hold a drawn image. */
const printedPictures = (page) =>
  page.$$eval(
    '.picture img',
    (els) => els.filter((e) => e.getAttribute('src')?.startsWith('data:image/jpeg')).length
  );

console.log('print instructions');
{
  const file = await render('/course/TESTFINISH/print', 'print');
  const { page, errors } = await open(file, { width: 1240, height: 1600 });
  await waitForPictures(page);
  const images = await printedPictures(page);
  const steps = await page.$$eval('.print-step', (els) => els.length);
  check('print: every step gets a picture', steps > 0 && images === steps, `${images}/${steps}`);

  // Fewer pieces per step gives more steps for the same course, each drawn again.
  await page.select('.per-step select', '3');
  await new Promise((r) => setTimeout(r, 300));
  await waitForPictures(page);
  const smaller = await page.$$eval('.print-step', (els) => els.length);
  const redrawn = await printedPictures(page);
  check('print: fewer pieces per step, more steps', smaller > steps, `${steps} -> ${smaller}`);
  check('print: new steps all get a picture', redrawn === smaller, `${redrawn}/${smaller}`);
  check(
    'print: pieces per step kept in the address',
    new URL(page.url()).searchParams.get('per') === '3',
    page.url()
  );
  check('print: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.close();
}

console.log('printed pages');
{
  // US Letter in points: 792 x 612 landscape for one step a page, 612 x 792
  // portrait for two. The parts list fills the first page, then each page
  // holds exactly its steps: none spills onto an extra page.
  for (const [pp, box] of [
    [1, '792 612'],
    [2, '612 792']
  ]) {
    const file = await render(`/course/TESTFINISH/print?pp=${pp}`, `print-pages-${pp}`);
    const { page, errors } = await open(file, { width: 1240, height: 1600, query: `?pp=${pp}` });
    await waitForPictures(page);
    const steps = await page.$$eval('.print-step', (els) => els.length);
    const pdf = Buffer.from(await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    const pages = (pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    const media = pdf.match(/\/MediaBox\s*\[\s*0 0 (\d+) (\d+)/);
    check(
      `printed pages ${pp} per page: US Letter, ${pp === 1 ? 'landscape' : 'portrait'}`,
      media && `${media[1]} ${media[2]}` === box,
      media?.[0] ?? 'no MediaBox'
    );
    check(
      `printed pages ${pp} per page: parts page plus one page per ${pp} steps`,
      pages === 1 + Math.ceil(steps / pp),
      `${pages} pages for ${steps} steps`
    );
    check(`printed pages ${pp}: no console errors`, errors.length === 0, errors.join(' | '));
    await page.close();
  }
}

console.log('print instructions for a generated course');
{
  const params = Buffer.from(
    JSON.stringify({
      v: 5,
      inventory: { sets: { starter_xxl: 1 }, corrections: {} },
      required: [],
      seed: 11,
      size: 'medium'
    })
  ).toString('base64url');
  const route = `/generate/print?p=${params}&s=1&per=5`;
  const file = await render(route, 'generate-print');
  const { page, errors } = await open(file, {
    width: 1240,
    height: 1600,
    query: `?p=${params}&s=1&per=5`
  });
  await waitForPictures(page);
  const steps = await page.$$eval('.print-step', (els) => els.length);
  const images = await printedPictures(page);
  check('generated print: steps drawn', steps > 0 && images === steps, `${images}/${steps}`);
  const title = await text(page, 'h1');
  check('generated print: suggestion title', title === 'Suggestion 1', title);
  const per = await page.$eval('.per-step select', (s) => s.value);
  check('generated print: pieces per step from the link', per === '5', per);
  const parts = await page.$$eval('.parts li', (els) => els.length);
  check('generated print: parts list', parts > 0, String(parts));
  check('generated print: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.close();
}

console.log('what can I build');
await bothWidths(
  'build page',
  await render('/build', 'build'),
  { inventory: true },
  async (page) => {
    const big = await text(page, '.big-number');
    check('build page: buildable count', /\d+ of \d+ saved courses/.test(big), big);
  }
);

console.log('generate');
{
  const params = Buffer.from(
    JSON.stringify({
      v: 5,
      inventory: { sets: { starter_xxl: 1 }, corrections: {} },
      required: [],
      seed: 11,
      size: 'medium'
    })
  ).toString('base64url');
  const file = await render(`/generate?p=${params}`, 'generate');
  await bothWidths(
    'generate',
    file,
    { inventory: true, query: `?p=${params}` },
    async (page, width) => {
      if (width !== 1440) return;
      await new Promise((r) => setTimeout(r, 1500));
      const tabs = await page.$$eval('[role=tab]', (els) => els.map((e) => e.textContent?.trim()));
      check('generate: suggestion shown', tabs.includes('Suggestion 1'), JSON.stringify(tabs));
      const buttons = await page.$$eval('button', (els) => els.map((e) => e.textContent?.trim()));
      check(
        'generate: permalink button',
        buttons.some((b) => b === 'Copy link'),
        JSON.stringify(buttons)
      );
      const chips = () =>
        page.$$eval('.chip', (els) =>
          els.map((e) => ({ text: e.textContent?.replace(/\s+/g, ' ').trim(), off: e.disabled }))
        );
      const mine = await chips();
      check(
        'generate: owned pieces with their count, unowned hidden',
        mine.some((c) => c.text === 'Curve ×84') && !mine.some((c) => c.off),
        JSON.stringify(mine)
      );
      await page.click('.only-mine input');
      const all = await chips();
      const cascade = all.find((c) => c.text?.endsWith('not in your boxes'));
      check(
        'generate: unowned pieces shown dimmed when the filter is off',
        all.length === mine.length + 1 && !!cascade && cascade.off,
        JSON.stringify(all)
      );
    }
  );
}

await browser.close();
for (const f of rendered) rmSync(f, { force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
