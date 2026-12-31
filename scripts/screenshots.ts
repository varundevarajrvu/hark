/**
 * `npm run shots`: retake every picture in docs/images from the real app in demo mode.
 *
 * Starts its own server on a spare port with a temporary data folder, signs up an invented user,
 * plays the scenes and saves the files. Needs `npm run build` first, a browser (found the same way
 * the browser agent finds one), and `ffmpeg` on the PATH for the GIF.
 */
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from 'playwright-core';
import { launchBrowser } from '../server/handoff/browser.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs/images');
const VIEW = { width: 390, height: 844 };
const PHONE = { viewport: VIEW, colorScheme: 'dark', timezoneId: 'Asia/Kolkata', locale: 'en-GB' } as const;
const EMAIL = 'asha@example.com';
const PASSWORD = 'a demo password';

const HOME_MESSAGES = [
  "Remember that I'm vegetarian",
  'Pay the electricity bill by Friday',
  'todo: renew my passport',
  'Build me a habit tracker',
  'Every weekday at 8, give me a briefing',
];

/** An invented page for the browser agent to read, so the picture needs no public site. */
const LIBRARY_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Corner Library</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { margin:0; font:22px/1.5 Georgia, serif; background:#f7f3ea; color:#22301f; }
  header { background:#22402b; color:#f7f3ea; padding:18px 64px; }
  h1 { margin:0; font-size:48px; }
  main { padding:16px 64px; } h2 { font-size:36px; margin:0 0 6px; }
  p { margin:0; padding:4px 0; border-top:2px solid #d9d0ba; font-size:30px; }
</style></head><body>
<header><h1>Corner Library</h1></header>
<main><h2>Opening hours</h2><p>Monday to Friday: 9 am to 8 pm</p><p>Saturday: 10 am to 6 pm</p><p>Sunday: closed</p></main></body></html>`;

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, 'localhost', resolve));
  return (server.address() as AddressInfo).port;
}

async function sparePort(): Promise<number> {
  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function startApp(dataDir: string): Promise<{ url: string; child: ChildProcess }> {
  const port = await sparePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      PORT: String(port), HOST: '127.0.0.1', VECTOR_PUBLIC_ORIGIN: '', VECTOR_ALLOW_SIGNUP: '1',
      VECTOR_DATA_DIR: dataDir, VECTOR_MASTER_KEY: '', VECTOR_MOCK_LLM: '1', VECTOR_PROVIDER: '',
      // Only for this process: lets the browser agent open the invented page on this computer.
      VECTOR_HANDOFF_ALLOW_LOCAL: '1',
    },
  });
  let errors = '';
  child.stderr!.on('data', (chunk) => (errors += chunk));
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`The demo server stopped:\n${errors}`);
    const res = await fetch(`${url}/api/auth/me`).catch(() => null);
    if (res?.status === 401) return { url, child };
    await sleep(200);
  }
  child.kill();
  throw new Error(`The demo server did not start:\n${errors}`);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Type into the composer and send, without waiting for the reply. */
async function send(page: Page, text: string): Promise<void> {
  const box = page.getByLabel('Message Vector');
  await box.fill(text);
  await box.press('Enter');
  await page.waitForURL(/#\/chat/);
  await page.locator('.composer.is-running').waitFor();
}

const settled = (page: Page) => page.locator('.composer:not(.is-running)').waitFor({ timeout: 60_000 });

async function shoot(page: Page, file: string): Promise<void> {
  await page.evaluate('document.activeElement?.blur(); document.fonts.ready.then(() => {})');
  await sleep(700); // entrance animations and the last frame of a panel
  await page.screenshot({ path: path.join(OUT, file) });
  report(file);
}

function report(file: string): void {
  console.log(`${file.padEnd(14)} ${Math.round(statSync(path.join(OUT, file)).size / 1024)} KB`);
}

async function signUp(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.getByRole('button', { name: 'Create account' }).first().click();
  await page.getByLabel('Name').fill('Asha');
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.getByLabel('Message Vector').waitFor();
}

/** Record the page at real speed as timed screenshots, then hand them to ffmpeg. */
async function recordGif(page: Page, file: string, tmp: string, play: () => Promise<void>): Promise<void> {
  const frames: Array<{ name: string; at: number }> = [];
  let filming = true;
  const camera = (async () => {
    while (filming) {
      const at = Date.now() / 1000;
      const name = `f${String(frames.length).padStart(4, '0')}.png`;
      await page.screenshot({ path: path.join(tmp, name) });
      frames.push({ name, at });
      await sleep(Math.max(0, 80 - (Date.now() - at * 1000)));
    }
  })();
  try {
    await play();
  } finally {
    filming = false;
  }
  await camera;
  const end = Date.now() / 1000;

  const list = frames.map((f, i) => `file '${f.name}'\nduration ${Math.max(0.01, (frames[i + 1]?.at ?? end) - f.at).toFixed(3)}`);
  writeFileSync(path.join(tmp, 'list.txt'), [...list, `file '${frames.at(-1)!.name}'`].join('\n'));
  const filter = `fps=12,scale=${VIEW.width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;
  const made = spawnSync('ffmpeg', ['-y', '-f', 'concat', '-i', 'list.txt', '-filter_complex', filter, '-loop', '0', path.join(OUT, file)], { cwd: tmp, encoding: 'utf8' });
  if (made.status !== 0) throw new Error(`ffmpeg failed:\n${made.stderr}`);
  report(file);
}

async function socialCard(browser: Browser): Promise<void> {
  const data = (file: string, type: string) => `data:${type};base64,${readFileSync(path.join(ROOT, file)).toString('base64')}`;
  const font = (pkg: string, file: string) => data(`node_modules/@fontsource-variable/${pkg}/files/${file}`, 'font/woff2');
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: Display; font-weight: 200 800; src: url(${font('bricolage-grotesque', 'bricolage-grotesque-latin-wght-normal.woff2')}); }
    @font-face { font-family: Text; font-weight: 100 900; src: url(${font('geist', 'geist-latin-wght-normal.woff2')}); }
    body { margin:0; width:1280px; height:640px; overflow:hidden; position:relative; background:#0b0d0c; color:#f2f4ee; font-family:Text; }
    .words { position:absolute; left:88px; top:0; height:640px; width:640px; display:flex; flex-direction:column; justify-content:center; }
    .name { display:flex; align-items:center; gap:18px; font:700 44px Display; }
    h1 { font:700 84px/1 Display; letter-spacing:-.03em; margin:36px 0 28px; }
    p { font-size:27px; line-height:1.4; color:#9ba39a; margin:0; }
    img { position:absolute; right:96px; bottom:40px; width:372px; }
  </style>
  <div class="words">
    <div class="name"><svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#c8ff2e" stroke-width="2.6" stroke-linecap="square"><circle cx="5.6" cy="18.4" r="2.6"/><path d="M9 15 18.4 5.6"/><path d="M11.6 4.3H19.7v8.1"/></svg>Vector</div>
    <h1>An agent that asks first.</h1>
    <p>Self-hosted. Remembers, runs on a schedule, and uses a real browser while you watch.</p>
  </div>
  <img src="${data('docs/images/approval.png', 'image/png')}">`);
  await page.evaluate('Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]).then(() => {})');
  await page.screenshot({ path: path.join(OUT, 'social.png') });
  await page.close();
  report('social.png');
}

async function main(): Promise<void> {
  if (!existsSync(path.join(ROOT, 'web/dist/index.html'))) throw new Error('Run `npm run build` first.');
  const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  mkdirSync(OUT, { recursive: true });
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vector-shots-'));
  const library = http.createServer((_req, res) => res.setHeader('content-type', 'text/html; charset=utf-8').end(LIBRARY_PAGE));
  let app: ChildProcess | undefined;
  let browser: Browser | undefined;
  try {
    const libraryPort = await listen(library);
    const started = await startApp(path.join(tmp, 'data'));
    app = started.child;
    browser = await launchBrowser({ headless: true });
    const context = await browser.newContext({ ...PHONE, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await signUp(page, started.url);

    for (const text of HOME_MESSAGES) {
      await send(page, text);
      await settled(page);
    }
    await page.goto(`${started.url}/#/`);
    await page.getByRole('button', { name: 'Pay', exact: true }).waitFor();
    await page.locator('.home-scroll').evaluate((el) => { el.scrollTop = 0; });
    await shoot(page, 'home.png');

    await send(page, 'Order a birthday cake for Friday');
    await page.getByRole('button', { name: 'Approve' }).waitFor();
    await shoot(page, 'approval.png');
    await page.getByRole('button', { name: 'Deny' }).click();
    await settled(page);

    await send(page, `Open http://localhost:${libraryPort}/ and read me the opening hours`);
    await settled(page);
    await sleep(500); // let the thread settle at the bottom before moving it
    await page.locator('.thread-scroll').evaluate((el) => {
      const card = [...el.querySelectorAll('.fr')].at(-1)!;
      el.scrollTop += card.getBoundingClientRect().top - el.getBoundingClientRect().top;
    });
    await shoot(page, 'browser.png');

    if (hasFfmpeg) {
      const live = await browser.newContext({ ...PHONE, deviceScaleFactor: 1, storageState: await context.storageState() });
      const film = await live.newPage();
      await film.goto(`${started.url}/#/`);
      await film.getByRole('button', { name: 'Pay', exact: true }).waitFor();
      await film.evaluate('document.fonts.ready.then(() => {})');
      await sleep(1000);
      await recordGif(film, 'demo.gif', tmp, async () => {
        await sleep(1800);
        await film.getByRole('button', { name: 'Pay', exact: true }).click();
        await film.getByRole('button', { name: 'Approve' }).waitFor();
        await sleep(2800);
        await film.getByRole('button', { name: 'Approve' }).click();
        await film.getByText('You approved it.').waitFor();
        await settled(film);
        await sleep(2500);
      });
    } else console.log('demo.gif       skipped: ffmpeg is not installed');

    await socialCard(browser);
  } finally {
    await browser?.close().catch(() => {});
    if (app && app.exitCode === null) {
      const gone = new Promise((resolve) => app!.once('exit', resolve));
      app.kill();
      await Promise.race([gone, sleep(5000)]);
    }
    library.close();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
