import { realpathSync, statSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {kindOf, documentFor, prepareDocument, pdfResource} from './documents.mjs';
import {ui} from './i18n.mjs';

const LOCAL = 'https://preview.invalid';
const HTML = /\.html?$/i;
const RESOURCE = /\.(?:html?|css|m?js|json|svg|png|jpe?g|gif|webp|avif|bmp|ico|woff2?|ttf|otf|wasm|mp[34]|webm|ogg|wav)$/i;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const limit = 32 * 1024 * 1024;

function loopback(host) {
  return host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
}

function webAddress(url) {
  return ['https:','http:'].includes(url.protocol) && !url.username && !url.password;
}

// A public page must never get the loopback viewer's local API privileges.
function publicAddress(url) {
  const host = url.hostname.replace(/\.$/,'');
  return webAddress(url) && host.includes('.') && !loopback(host) &&
    !/(^|\.)(localhost|local|internal|home|lan)$/.test(host) &&
    !/^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[78]\d|9\d|1[01]\d|12[0-7]))\./.test(host);
}

function contained(root, target) {
  const rel = path.relative(root, target);
  return rel && !path.isAbsolute(rel) && !rel.split(path.sep).includes('..');
}

function checkPath(value) {
  const windows = process.platform === 'win32';
  const body = windows ? value?.replace(/^[a-z]:[/\\]/i, '') : value;
  if (!value || CONTROL.test(value) || /^[/\\]{2}/.test(value) || body.includes(':') ||
      (windows && /(^|[\\/])(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|[\\/]|$)/i.test(body))) {
    throw new Error(ui.unsupportedPath);
  }
}

export function targetFor(cwd, input) {
  if (!input || input.length > 8192 || CONTROL.test(input)) throw new Error(ui.invalidTarget);
  if (/^https?:/i.test(input)) {
    if (!/^https?:\/\/[^/?#\\\s]+/i.test(input) || input.includes('\\') || !URL.canParse(input)) throw new Error(ui.invalidUrl);
    const url = new URL(input);
    const local = loopback(url.hostname);
    if (!webAddress(url) || !(local || publicAddress(url))) throw new Error(ui.unsupportedUrl);
    return { kind:'html', network:local?'loopback':'public', url:url.href, external:url.href, name:url.host };
  }
  checkPath(cwd);
  if (/^file:\/\/(?!\/)/i.test(input)) throw new Error(ui.localOnly);
  const native = /^file:\/\//i.test(input) ? fileURLToPath(input) : input;
  checkPath(native);
  const kind = kindOf(native);
  // Match fs.promises.realpath in assetFor, including Windows short names.
  const file = realpathSync.native(path.resolve(cwd, native));
  checkPath(file);
  const meta = statSync(file);
  if (!meta.isFile() || kindOf(file) !== kind || meta.size > limit) {
    throw new Error(ui.invalidFile);
  }
  const name = path.basename(file);
  return { file, kind, root:path.dirname(file), name, external:pathToFileURL(file).href,
    url:LOCAL + '/' + (kind === 'html' ? encodeURIComponent(name) : '__viewer') };
}

export async function startBrowser() {
  // Let the terminal show its loading state and set up ConPTY during this import.
  const {chromium} = await import('playwright-core');
  const first = process.platform === 'darwin' ? ['chrome', 'msedge'] : ['msedge', 'chrome'];
  for (const channel of [...first, undefined]) {
    try {
      return await chromium.launch({ channel, headless: true, chromiumSandbox: true, timeout: 12000 });
    } catch (error) {
      if (process.env.HTML_PREVIEW_DEBUG) console.error(error.message.split('\n')[0]);
    }
  }
  throw new Error(ui.startFailed);
}

// Chromium acknowledges a new viewport before the document receives "resize".
// Let layout and the page's own resize handlers finish before capturing it.
export async function resizePage(page, viewport, zoom=1) {
  await page.evaluate(value => { window.viewerZoom = value; }, zoom);
  await page.setViewportSize(viewport);
  if (page.url().endsWith('/__viewer')) await page.evaluate(()=>window.dispatchEvent(new Event('resize')));
  await afterPaint(page);
}

// Chromium paints the page at the requested density. This keeps the layout,
// scroll position and mouse coordinates in CSS pixels, even after zooming.
async function captureFrame(session, viewport, {pixelWidth,pixelHeight}, density, moving) {
  const width = Math.round(pixelWidth * density);
  const height = Math.round(pixelHeight * density);
  const options = {format:'png', fromSurface:true, optimizeForSpeed:true};
  // A direct surface capture skips layout queries and rescaling while moving.
  // The next idle frame always uses the requested physical resolution.
  if (moving && viewport.width <= width && viewport.height <= height) {
    const {data} = await session.send('Page.captureScreenshot', options);
    return Buffer.from(data,'base64');
  }
  // Rounding the CSS viewport can leave the two ratios slightly different.
  // Clip the fractional edge instead of asking WezTerm to stretch the PNG.
  const scale = Math.max(width / viewport.width, height / viewport.height);
  const {cssVisualViewport: {pageX, pageY}} = await session.send('Page.getLayoutMetrics');
  const {data} = await session.send('Page.captureScreenshot', {
    ...options,
    clip:{x:pageX, y:pageY, width:width/scale, height:height/scale, scale},
  });
  return Buffer.from(data,'base64');
}

async function afterPaint(page) {
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
    setTimeout(() => resolve(false), 300);
  }));
}

export async function scrollPage(page, dy) {
  await page.evaluate(top => {
    const options = {top,behavior:'instant'};
    // Apps such as Plannotator put the document inside a scrolling main pane.
    let el = document.elementFromPoint(innerWidth/2,innerHeight/2);
    while (el && el !== document.scrollingElement) {
      if (el.scrollHeight > el.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) {
        el.scrollBy(options);
        return;
      }
      el = el.parentElement;
    }
    window.scrollBy(options);
  }, dy);
}

export async function navigateHistory(page, direction) {
  // Playwright's first goto can leave about:blank in browser history.
  // The Navigation API exposes only this document's same-origin entries.
  const back = direction === 'back';
  const allowed = await page.evaluate(back =>
    back ? window.navigation.canGoBack : window.navigation.canGoForward, back);
  if (!allowed) return back ? ui.firstPage : ui.lastPage;
  if (back) await page.goBack({waitUntil:'domcontentloaded'});
  else await page.goForward({waitUntil:'domcontentloaded'});
  await afterPaint(page);
}

export function inputEvent(key, raw) {
  const press = {up:'ArrowUp',down:'ArrowDown',left:'ArrowLeft',right:'ArrowRight',
    delete:'Delete',home:'Home',end:'End','\x7f':'Backspace','\b':'Backspace',
    '\t':'Tab','\r':'Enter','\n':'Enter'}[key];
  if (press) return {press};
  if (raw && !CONTROL.test(raw)) return {text:raw};
}

export async function hasEditableFocus(page) {
  return page.evaluate(() => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (!el || el.matches(':disabled') || el.readOnly) return false;
    return el.isContentEditable || el.tagName === 'TEXTAREA' ||
      (el.tagName === 'INPUT' && ['text','search','email','url','tel','password','number'].includes(el.type));
  });
}

export async function interact(page, {x,y,delta,to,drag,press,text}) {
  if (press) await page.keyboard.press(press);
  else if (text) await page.keyboard.insertText(text);
  else if (to) {
    if (!drag || drag === 'start') {
      // On macOS a drag inside the previous selection moves it instead of
      // starting another selection. Only reset on the first actual motion.
      await page.evaluate(() => getSelection()?.removeAllRanges());
      await page.mouse.move(x,y);
      await page.mouse.down();
    }
    try {
      await page.mouse.move(to.x,to.y);
    } catch (error) {
      await page.mouse.up().catch(()=>{});
      throw error;
    }
    if (drag === 'start' || drag === 'move') return;
    await page.mouse.up();
  } else if (delta) {
    await page.mouse.move(x,y);
    await page.mouse.wheel(0,delta);
    return;
  } else {
    // Let the page handle the click first. Only adapt the link's default
    // action, so client-side routing and event handlers keep working.
    await page.evaluate(() => {
      window.__wezPreviewBlocked = false;
      if (window.__wezPreviewLinks) return;
      window.__wezPreviewLinks = true;
      window.addEventListener('click', event => {
        if (event.defaultPrevented) return;
        const a = event.composedPath().find(el => el.matches?.('a[href],area[href]'));
        if (!a) return;
        const url = new URL(a.getAttribute('href'), a.baseURI);
        if (url.protocol === 'javascript:') return;
        if (url.origin !== location.origin || a.hasAttribute('download')) {
          event.preventDefault();
          window.__wezPreviewBlocked = true;
        } else if (a.target === '_blank' || (!a.target && document.querySelector('base[target="_blank"]'))) {
          // A local target=_blank link belongs in this split, not a hidden tab.
          event.preventDefault();
          location.assign(url.href);
        }
      });
    });
    await page.mouse.click(x,y);
  }
  // A real link may replace the frame during the click.
  await afterPaint(page).catch(async error => {
    if (!/navigation|context was destroyed/i.test(error.message)) throw error;
    await page.waitForLoadState('domcontentloaded');
  });
  if (!delta && !to && !press && !text && await page.evaluate(() => window.__wezPreviewBlocked === true)
      .catch(() => false)) return ui.externalLink;
}

// Each preview uses a new browser context, with no personal profile or public server.
// Resolve local assets below the HTML directory, even after following symlinks.
export async function assetFor(root, pathname) {
  const parts = decodeURIComponent(pathname).split('/').slice(1);
  if (parts.some(p => !p || p.startsWith('.') || /[\\:]/.test(p) || CONTROL.test(p))) return;
  const candidate = path.join(root, ...parts);
  if (!RESOURCE.test(candidate) || !contained(root, candidate)) return;
  const file = await realpath(candidate);
  if (!contained(root, file) || !RESOURCE.test(file)) return;
  const meta = await stat(file);
  if (!meta.isFile() || meta.size > limit) return;
  return file;
}

export async function openPage(browser, target, viewport, onBlocked = () => {}) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 1, offline: Boolean(target.file), serviceWorkers: 'block',
    acceptDownloads: false, reducedMotion: 'reduce'
  });
  const assets = new Set(target.file ? [target.file] : []);
  const origin = new URL(target.url).origin;
  try {
    await context.routeWebSocket(/.*/, socket => {
      const endpoint = new URL(socket.url());
      endpoint.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:';
      if (target.network === 'loopback' && endpoint.origin === origin) socket.connectToServer();
      else socket.close();
    });
    // Keep public browsing on Chromium's network stack (including OS proxy
    // settings). CDP pauses every redirect hop, unlike route.continue().
    if (target.network !== 'public') await context.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      const reject = async () => {
        if (req.isNavigationRequest()) onBlocked(ui.blockedLink);
        // Aborted navigation leaves the old page usable instead of rendering
        // Chromium's error screen when a linked file cannot be served.
        await route.abort('aborted').catch(() => {});
      };
      try {
        const read = ['GET','HEAD'].includes(req.method());
        if (url.origin !== origin || (!read && !(target.network === 'loopback' && req.method()==='POST'))) {
          return await reject();
        }
        if (target.file) {
          if (target.kind !== 'html') {
            if (url.pathname === '/__viewer') {
              return await route.fulfill(await documentFor(target));
            }
            if (req.isNavigationRequest()) return await reject();
            if (target.kind === 'pdf') {
              const resource = pdfResource(url.pathname,target);
              return resource ? await route.fulfill(resource) : await reject();
            }
            if (req.resourceType() !== 'image') return await reject();
            if (target.kind === 'image') {
              return url.pathname === '/__image' ? await route.fulfill({path:target.file}) : await reject();
            }
            if (!/\.(png|jpe?g|svg|gif|webp|bmp|ico|avif)$/i.test(url.pathname)) return await reject();
          }
          const file = await assetFor(target.root, url.pathname);
          if (!file) return await reject();
          if (assets.size < 128) assets.add(file);
          // Avoid network requests even for name resolution. The data stays in this process.
          return await route.fulfill({ path: file, ...(HTML.test(file) && {contentType: 'text/html; charset=utf-8'}) });
        }
        // Keep local event streams live. Other requests validate redirects before
        // serving them to the browser (including redirects to private hosts).
        if (target.network==='loopback' && req.resourceType()==='eventsource') return await route.continue();
        const response = await route.fetch({maxRedirects:0, timeout:15000});
        try {
          const location = response.headers().location;
          if (location && response.status() >= 300 && response.status() < 400) {
            const dest = new URL(location,url);
            if (dest.origin!==origin) return await reject();
          }
          await route.fulfill({response});
        } finally { await response.dispose(); }
      } catch { await reject(); }
    });
    const page = await context.newPage();
    context.on('page', other => { if (other !== page) void other.close().catch(() => {}); });
    const session = await context.newCDPSession(page);
    if (target.network === 'public') {
      session.on('Fetch.requestPaused',({requestId,request})=>{
        const allow = ['GET','HEAD'].includes(request.method) && publicAddress(new URL(request.url));
        const send = allow ? session.send('Fetch.continueRequest',{requestId})
          : session.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
        void send.catch(()=>{}); // Context closing.
      });
      await session.send('Fetch.enable',{patterns:[{urlPattern:'http://*'},{urlPattern:'https://*'}]});
    }
    page.setDefaultTimeout(6500);
    const response = await page.goto(target.url, {waitUntil:target.network?'domcontentloaded':'load',
      timeout:target.network?30000:10000});
    if (!response?.ok()) throw new Error(ui.requestFailed);
    // Local apps may mount after DOMContentLoaded. Avoid sending a full blank
    // frame and waiting for the next refresh before showing the first content.
    if (target.network === 'loopback') {
      await page.waitForFunction(() => !!document.body?.innerText.trim() ||
        !!document.querySelector('body img, body svg, canvas, video, iframe, input, textarea'),
        null, {timeout:600}).catch(error => {
          if (error.name !== 'TimeoutError') throw error;
        });
    }
    await page.evaluate(() => Promise.race([document.fonts.ready.then(() => true), new Promise(r => setTimeout(r, 900))]));
    await prepareDocument(page, target.kind);
    const capture = (size, density=1, moving=false) => captureFrame(session, page.viewportSize(), size, density, moving);
    return {context, page, assets, capture};
  } catch (error) {
    await context.close();
    throw error;
  }
}
