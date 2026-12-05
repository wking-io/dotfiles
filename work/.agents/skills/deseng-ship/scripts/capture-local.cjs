#!/usr/bin/env node
'use strict';
/**
 * Capture screenshots of the local Dash server (the worktree's `prod:<worktree>`
 * Rex tab, $DASH_BASE) through the shared debug Chrome on port 9222 that
 * dash-browser-verify uses. Optionally drives the page first (click, fill,
 * submit) and captures the same steps on a second "before" server.
 *
 * Run from inside a Stratus worktree: Playwright comes from its node_modules
 * (or NODE_PATH). CAP=~/.agents/skills/deseng-ship/scripts/capture-local.cjs
 *
 * 1. One element, light and dark:
 *   ROUTE='workers/services/view/<worker>/production/settings' \
 *   TARGET='button[aria-label="E2E_VERSION"]' CLIP_TO='table' HEADER='variables and secrets' \
 *   node $CAP <label> [outDir]
 *   → <label>-light.png, <label>-dark.png; prints TARGET's class per capture.
 *
 * 2. A form, before/after, filled + error (the form-screenshot rules):
 *   ROUTE='settings/notifications/silences/create' MODES=light \
 *   BEFORE_BASE=https://localhost:7544 STEPS=steps.json node $CAP silence [outDir]
 *   with steps.json:
 *     [{"click": {"role": "button", "name": "1h"}},
 *      {"shot": "filled", "clip": "form"},
 *      {"click": {"role": "button", "name": "Save"}},
 *      {"shot": "error", "clip": "form"}]
 *   → silence-before-filled-light.png, silence-after-filled-light.png,
 *     silence-before-error-light.png, silence-after-error-light.png
 *
 * Steps (STEPS: inline JSON or a file path), run in order on each page load:
 *   {"click": L}  {"hover": L}  {"fill": L, "value": "text"}  ("" clears)
 *       click/hover take "force": true to act on a disabled control (a
 *       submit that stays disabled on one side would otherwise time out)
 *   {"press": "Enter", "on": L}  (no "on": the focused element)
 *   {"waitFor": L, "state": "visible"|"hidden"}  {"wait": ms}
 *   {"eval": "js expression"}  run in page context; prints non-undefined JSON result
 *   {"shot": "name", "clip": L}  crop to L; without clip, to the open dialog,
 *       else TARGET (+ CLIP_TO/HEADER), else the viewport.
 *   L (locator) is a CSS/Playwright selector string, or an object:
 *     {"role": "button", "name": "Save", "exact": true}, {"label": "Name"},
 *     {"placeholder": "..."}, {"text": "..."}, {"css": "..."}
 *     plus optional "within": L (search inside it) and "nth": n (-1 = last).
 *   A locator must match one visible element; use nth or within otherwise.
 *   Without a "shot" step, one capture per mode is taken after the steps.
 *
 * File names: <label>[-before|-after][-<shot>]-<mode>.png; "-before/-after"
 * only with BEFORE_BASE (after = DASH_BASE). On failure the script saves
 * <file stem>-FAIL.png of the viewport, closes its page, and exits non-zero.
 *
 * Env:
 *   ROUTE         path after /<accountId>/ (required)
 *   TARGET        CSS selector, must be unique; required without STEPS
 *   CLIP_TO       closest() selector around TARGET to crop to
 *   HEADER        regex for a heading just above CLIP_TO to include
 *   STEPS         steps JSON or path to a JSON file
 *   BEFORE_BASE   before server (e.g. the staging build); runs the same steps
 *   MODES         comma list, default "light,dark"; form shots use "light"
 *   ACCOUNT_NAME  account, resolved by name (default "Burrito Bot")
 *   ACCOUNT_ID    account ID instead, for test accounts Burrito Bot can't stand in for
 *   DASH_BASE     after server; set by the stratus-prod pi extension
 *   STEP_TIMEOUT  ms per step and per wait (default 15000)
 *   PAGE_TIMEOUT  ms per page load + steps + shots before it is killed (default 90000)
 *
 * Each mode is its own page load with the theme set before the app boots
 * (localStorage read and persistence API response), so old and new components
 * both render in that mode. Writes of the theme are blocked: the user's saved
 * Appearance never changes. The page always closes, also on errors and
 * timeouts. At most 3 runs share :9222 at once (lock dirs under
 * ~/.local/state/capture-local/); others wait for a slot.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium, request } = loadPlaywright();

// Playwright from NODE_PATH, else from the Stratus worktree this runs in (pnpm keeps it under .pnpm).
function loadPlaywright() {
  try { return require('playwright'); } catch {}
  for (let dir = process.cwd(); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const pnpm = path.join(dir, 'node_modules/.pnpm');
    const hit = fs.existsSync(pnpm) && fs.readdirSync(pnpm).find(d => /^playwright@\d/.test(d));
    if (hit) return require(path.join(pnpm, hit, 'node_modules/playwright'));
  }
  throw new Error('Playwright not found: run from a Stratus worktree with node_modules, or set NODE_PATH.');
}

const SESSION_COOKIES = ['vses2', 'edgesessions_enabled', 'CF_AppSession', '__cf_logged_in', 'curr-account'];
const DIALOG = '[role="dialog"]:visible, [role="alertdialog"]:visible';
const label = process.argv[2];
const outDir = process.argv[3] || '/tmp';
const afterBase = process.env.DASH_BASE || 'https://localhost:7445';
const beforeBase = process.env.BEFORE_BASE || '';
const accountName = process.env.ACCOUNT_NAME || 'Burrito Bot';
const { ROUTE, TARGET } = process.env;
const clipTo = process.env.CLIP_TO || '';
const header = process.env.HEADER || '';
const modes = (process.env.MODES || 'light,dark').split(',').map(m => m.trim()).filter(Boolean);
const stepTimeout = Number(process.env.STEP_TIMEOUT || 15000);
const pageTimeout = Number(process.env.PAGE_TIMEOUT || 90000);
const steps = readSteps(process.env.STEPS);

if (!label || !ROUTE || (!TARGET && !steps.length) || modes.some(m => m !== 'light' && m !== 'dark')) {
  console.error('Usage: ROUTE=... (TARGET=... | STEPS=...) [MODES=light,dark] [BEFORE_BASE=...] node capture-local.cjs <label> [outDir]');
  process.exit(1);
}

function readSteps(raw) {
  if (!raw) return [];
  const text = raw.trim().startsWith('[') ? raw : fs.readFileSync(raw, 'utf8');
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error('STEPS must be a JSON array');
  return parsed;
}

// --- Lock: at most 3 runs on :9222 at once (same pattern as form-migration-status/heavy.sh).
const lockRoot = path.join(os.homedir(), '.local/state/capture-local');
const LOCK_SLOTS = 3;
let lockDir = null;
function releaseLock() {
  if (lockDir) fs.rmSync(lockDir, { recursive: true, force: true });
  lockDir = null;
}
async function acquireLock() {
  fs.mkdirSync(lockRoot, { recursive: true });
  let warned = false;
  for (;;) {
    for (let i = 1; i <= LOCK_SLOTS; i++) {
      const dir = path.join(lockRoot, `slot${i}`);
      try {
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'pid'), String(process.pid));
        lockDir = dir;
        return;
      } catch {
        // Clear a slot whose owner died (or never wrote its pid within a minute).
        let pid = 0;
        try { pid = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8')); } catch {}
        let alive = false;
        try { alive = pid > 0 ? (process.kill(pid, 0), true) : Date.now() - fs.statSync(dir).mtimeMs < 60000; } catch {}
        if (!alive) fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    if (!warned) console.error(`Waiting for a capture slot (${LOCK_SLOTS} runs already use :9222)…`);
    warned = true;
    await new Promise(r => setTimeout(r, 2000));
  }
}
process.on('exit', releaseLock);
let currentPage = null;
function closeAndExit(code, message) {
  if (message) console.error(message);
  const done = () => process.exit(code);
  setTimeout(done, 3000);
  (currentPage ? currentPage.close() : Promise.resolve()).then(done, done);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => closeAndExit(130));
for (const event of ['uncaughtException', 'unhandledRejection']) process.on(event, e => closeAndExit(1, (e && e.message) || e));

// --- Locators and steps.
function locate(page, spec) {
  if (typeof spec === 'string') return page.locator(spec).filter({ visible: true });
  const root = spec.within ? locate(page, spec.within) : page;
  const exact = spec.exact;
  let loc;
  if (spec.role) loc = root.getByRole(spec.role, spec.name === undefined ? {} : { name: spec.name, exact });
  else if (spec.label) loc = root.getByLabel(spec.label, { exact });
  else if (spec.placeholder) loc = root.getByPlaceholder(spec.placeholder, { exact });
  else if (spec.text) loc = root.getByText(spec.text, { exact });
  else if (spec.css) loc = root.locator(spec.css);
  else throw new Error(`Locator needs role, label, placeholder, text or css: ${JSON.stringify(spec)}`);
  loc = loc.filter({ visible: true });
  if (spec.nth !== undefined) loc = spec.nth === -1 ? loc.last() : loc.nth(spec.nth);
  return loc;
}

async function runStep(page, step) {
  const opts = { timeout: stepTimeout };
  const force = { ...opts, force: Boolean(step.force) };
  if (step.click !== undefined) return locate(page, step.click).click(force);
  if (step.hover !== undefined) return locate(page, step.hover).hover(force);
  if (step.fill !== undefined) return locate(page, step.fill).fill(String(step.value ?? ''), opts);
  if (step.press !== undefined) {
    return step.on === undefined ? page.keyboard.press(step.press) : locate(page, step.on).press(step.press, opts);
  }
  if (step.waitFor !== undefined) return locate(page, step.waitFor).waitFor({ state: step.state || 'visible', ...opts });
  if (step.eval !== undefined) {
    const res = await page.evaluate(step.eval);
    if (res !== undefined) console.log(`eval: ${JSON.stringify(res)}`);
    return;
  }
  if (step.wait !== undefined) return page.waitForTimeout(Math.min(Number(step.wait), stepTimeout));
  throw new Error(`Unknown step: ${JSON.stringify(step)}`);
}

// --- Cropping.
async function targetClip(page) {
  return page.evaluate(
    ({ selector, clipSelector, headerPattern }) => {
      const t = document.querySelector(selector);
      const region = (clipSelector && t.closest(clipSelector)) || t;
      const r = region.getBoundingClientRect();
      let top = r.top;
      if (headerPattern) {
        const re = new RegExp(headerPattern, 'i');
        for (const el of document.querySelectorAll('h1,h2,h3,h4,[role="heading"],span,div')) {
          const hr = el.getBoundingClientRect();
          if (hr.bottom <= r.top && r.top - hr.bottom < 120 && re.test(el.textContent || '') && el.children.length < 6) top = Math.min(top, hr.top);
        }
      }
      top = Math.max(0, top - 16);
      return { x: Math.max(0, r.left - 16), y: top, width: r.width + 32, height: r.bottom - top + 16 };
    },
    { selector: TARGET, clipSelector: clipTo, headerPattern: header }
  );
}

async function regionClip(locator) {
  await locator.scrollIntoViewIfNeeded({ timeout: stepTimeout });
  const b = await locator.boundingBox({ timeout: stepTimeout });
  if (!b) throw new Error('Clip region has no box (hidden?)');
  return { x: Math.max(0, b.x - 16), y: Math.max(0, b.y - 16), width: b.width + 32, height: b.height + 32 };
}

async function capture(page, file, step, lastWasHover) {
  if (!lastWasHover) await page.mouse.move(0, 0);
  await page.waitForTimeout(800);
  let clip;
  if (step && step.clip !== undefined) clip = await regionClip(locate(page, step.clip));
  else if (step && (await page.locator(DIALOG).count())) clip = await regionClip(page.locator(DIALOG).last());
  else if (TARGET) {
    const target = page.locator(TARGET);
    await target.scrollIntoViewIfNeeded({ timeout: stepTimeout });
    if (!step) await page.evaluate(() => window.scrollBy(0, -180));
    clip = await targetClip(page);
  }
  const vp = page.viewportSize();
  if (clip) {
    const bottom = Math.min(clip.y + clip.height, vp.height);
    if (clip.y + clip.height > vp.height) console.error(`  note: ${path.basename(file)} cut at the viewport bottom`);
    clip = { x: clip.x, y: clip.y, width: Math.min(clip.width, vp.width - clip.x), height: bottom - clip.y };
  }
  await page.screenshot({ path: file, clip, animations: 'disabled' });
  const cls = TARGET && !step ? `  target class: ${await page.locator(TARGET).getAttribute('class')}` : '';
  console.log(`${file}${cls}`);
}

// --- One page load: theme, account, route, steps, shots. Always closes the page.
async function runPage(context, base, side, mode) {
  const stem = [label, side].filter(Boolean).join('-');
  const page = await context.newPage();
  currentPage = page;
  let lastFile = path.join(outDir, `${stem}-${mode}`);
  const watchdog = setTimeout(() => {
    console.error(`Timed out after ${pageTimeout} ms (${side || 'page'} ${mode}); closing the page.`);
    page.close().catch(() => {});
  }, pageTimeout);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ colorScheme: mode });
    await page.addInitScript(dark => {
      // A proxy, not a real write: style-const reads localStorage['dark-mode'] by property, and a real
      // write would fire `storage` events into other agents' tabs on the same server.
      const value = dark ? 'on' : 'off';
      const real = window.localStorage;
      const proxy = new Proxy(real, {
        get(t, k) {
          if (k === 'dark-mode') return value;
          if (k === 'getItem') return key => (key === 'dark-mode' ? value : t.getItem(key));
          if (k === 'setItem') return (key, v) => { if (key !== 'dark-mode') t.setItem(key, v); };
          const v = Reflect.get(t, k, t);
          return typeof v === 'function' ? v.bind(t) : v;
        },
        set(t, k, v) { if (k !== 'dark-mode') t[k] = v; return true; }
      });
      Object.defineProperty(window, 'localStorage', { value: proxy, configurable: true });
      const applyTheme = () => {
        const h = document.documentElement;
        if (!h) return;
        h.setAttribute('data-mode', dark ? 'dark' : 'light');
        h.classList.toggle('dark-mode', dark);
        h.style.colorScheme = dark ? 'dark' : 'light';
      };
      applyTheme();
      document.addEventListener('DOMContentLoaded', () => {
        applyTheme();
        const s = document.createElement('style');
        s.textContent = '#onetrust-consent-sdk{display:none!important}';
        document.head.appendChild(s);
      });
    }, mode === 'dark');
    // route.fetch() rejects the local server's self-signed cert, so refetch through an API context that accepts it.
    const api = await request.newContext({ ignoreHTTPSErrors: true });
    page.once('close', () => api.dispose().catch(() => {}));
    await page.route('**/api/v4/persistence/user*', async route => {
      const req = route.request();
      try {
        if (req.method() !== 'GET') return await ((req.postData() || '').includes('darkMode') ? route.abort() : route.continue());
        const res = await api.get(req.url(), { headers: await req.allHeaders(), timeout: stepTimeout });
        const body = await res.json().catch(() => null);
        if (body && body.result) body.result.darkMode = mode === 'dark' ? 'on' : 'off';
        await route.fulfill({ status: res.status(), headers: res.headers(), body: body ? JSON.stringify(body) : await res.body() });
      } catch (e) {
        if (!page.isClosed()) await route.continue().catch(() => {});
      }
    });

    await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    const accountId = process.env.ACCOUNT_ID || await page.evaluate(async name => {
      const j = await (await fetch('/api/v4/accounts?per_page=50&name=' + encodeURIComponent(name))).json();
      const match = (j.result || []).find(a => a.name === name);
      return match ? match.id : null;
    }, accountName);
    if (!accountId) throw new Error(`Account "${accountName}" not found for this login (is the debug Chrome logged in?).`);
    await page.goto(`${base}/${accountId}/${ROUTE}`, { waitUntil: 'domcontentloaded', timeout: 45000 });

    if (TARGET) {
      const target = page.locator(TARGET);
      await target.first().waitFor({ state: 'visible', timeout: 45000 });
      if ((await target.count()) !== 1) throw new Error(`TARGET matched ${await target.count()} elements; it must be unique.`);
    } else {
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    }

    let shots = 0;
    let lastWasHover = false;
    for (const [i, step] of steps.entries()) {
      if (step.shot !== undefined) {
        lastFile = path.join(outDir, `${stem}-${step.shot}-${mode}`);
        await capture(page, `${lastFile}.png`, step, lastWasHover);
        shots++;
      } else {
        try { await runStep(page, step); } catch (e) { throw new Error(`Step ${i + 1} ${JSON.stringify(step)}: ${e.message.split('\n')[0]}`); }
        lastWasHover = step.hover !== undefined;
      }
    }
    if (!shots) await capture(page, `${lastFile}.png`, null, lastWasHover);
  } catch (error) {
    if (!page.isClosed()) await page.screenshot({ path: `${lastFile}-FAIL.png`, timeout: 5000 }).then(() => console.error(`  saved ${lastFile}-FAIL.png`), () => {});
    throw error;
  } finally {
    clearTimeout(watchdog);
    await page.close().catch(() => {});
    currentPage = null;
  }
}

function otherLockActive() {
  for (let i = 1; i <= LOCK_SLOTS; i++) {
    const dir = path.join(lockRoot, `slot${i}`);
    if (dir === lockDir || !fs.existsSync(dir)) continue;
    let pid = 0;
    try { pid = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8')); } catch {}
    try { if (pid > 0) { process.kill(pid, 0); return true; } } catch {}
  }
  return false;
}

async function pruneExcessLocalhostTabs(limit = 10) {
  if (otherLockActive()) return;
  try {
    const res = await fetch('http://127.0.0.1:9222/json/list', { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return;
    const targets = await res.json();
    const pages = targets.filter(t => t.type === 'page' && /^(?:https?:\/\/localhost:|about:blank)/.test(t.url || ''));
    if (pages.length <= limit) return;
    for (const tab of pages.slice(limit)) {
      await fetch(`http://127.0.0.1:9222/json/close/${tab.id}`, { signal: AbortSignal.timeout(2000) }).catch(() => {});
    }
  } catch {}
}

async function connectWithRetry(url, { attempts = 3, timeout = 20000, backoffMs = 2000 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await chromium.connectOverCDP(url, { timeout });
    } catch (err) {
      const msg = String((err && err.message) || err);
      const retryable = /Timeout|ECONNRESET/i.test(msg);
      if (!retryable || attempt === attempts) throw err;
      await new Promise(r => setTimeout(r, backoffMs * attempt));
    }
  }
}

(async () => {
  await acquireLock();
  await pruneExcessLocalhostTabs();
  const browser = await connectWithRetry('http://127.0.0.1:9222');
  try {
    const context = browser.contexts()[0];
    const live = await context.cookies('https://dash.cloudflare.com');
    if (!live.some(c => c.name === 'vses2')) throw new Error('No vses2 cookie: log the debug Chrome into dash.cloudflare.com first.');
    const sides = beforeBase ? [['before', beforeBase], ['after', afterBase]] : [['', afterBase]];
    for (const [, base] of sides) {
      const domain = new URL(base).hostname;
      await context.addCookies(
        live
          .filter(c => SESSION_COOKIES.includes(c.name))
          .map(c => ({ name: c.name, value: c.value, domain, path: '/', httpOnly: c.httpOnly, secure: true, sameSite: 'Lax' }))
      );
    }
    for (const [side, base] of sides) for (const mode of modes) await runPage(context, base, side, mode);
  } finally {
    await browser.close().catch(() => {});
  }
})().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
