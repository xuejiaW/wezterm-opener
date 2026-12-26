#!/usr/bin/env node
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync, watchFile, unwatchFile } from 'node:fs';
import path from 'node:path';
import {ui} from './i18n.mjs';
import { hasEditableFocus, inputEvent, interact, navigateHistory, openPage, resizePage, scrollPage, startBrowser, targetFor } from './browser.mjs';
import { decoder, dimensions, enableMouseInput, enter, imageFrame, leave, mapPointer, message, viewport } from './terminal.mjs';

const [target] = process.argv.slice(2);
const cwd = process.cwd();
if (!target || target === '--help') {
  console.log(ui.usage);
  console.log(ui.resolutionHelp);
  console.log(ui.languageHelp);
  process.exit(target ? 0 : 1);
}
const {stdin, stdout} = process;
if (!stdin.isTTY || !stdout.isTTY) {
  console.error(ui.terminalRequired);
  process.exit(1);
}
let browser, current, pending = true;
let size, zoom = 1, scroll = 0, liveTimer;
const requestedScale = Number(process.env.WEZTERM_VIEWER_RENDER_SCALE);
const density = requestedScale >= 0.5 && requestedScale <= 2 ? requestedScale : 1;
let showResolution = false;
let typing = false;
let focusRequest;
const heldKeys = [];
let busy = false, stopping = false, needSize = true, needsPaint = false;
let resizeDelay, reloadDelay, settle, afterInput, lastImage;
let notice = '';
const inputs = [];

function resetPage() {
  for (const file of current?.assets ?? []) unwatchFile(file);
  clearTimeout(reloadDelay);
  clearTimeout(settle);
  clearTimeout(afterInput);
  inputs.length = 0;
  typing = false;
  focusRequest = undefined;
  heldKeys.length = 0;
}

async function stop() {
  if (stopping) return;
  stopping = true;
  resetPage();
  clearInterval(liveTimer);
  clearTimeout(resizeDelay);
  stdin.pause();
  leave();
  // The helper can still be setting VT input if the pane was closed early.
  await mouseReady;
  stdin.setRawMode(false);
  const deadline = setTimeout(() => process.exit(0), 3000);
  await browser?.close().catch(() => {});
  clearTimeout(deadline);
  process.exitCode = 0;
}

function reload() {
  if (pending) return;
  pending = true;
  schedule();
}

function openExternal() {
  let url;
  try { url = current?.target.external ?? targetFor(cwd,target).external; } catch { return; }
  // Keep the URL one argument even when a directory contains spaces or punctuation.
  const bin = process.platform === 'darwin' ? '/usr/bin/open' : process.platform==='linux' ? 'xdg-open' : [
    ...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA]
      .filter(Boolean).flatMap(dir => ['Microsoft/Edge/Application/msedge.exe','Google/Chrome/Application/chrome.exe']
        .map(file => path.join(dir,file)))
  ].find(existsSync);
  if (!bin) return message(ui.externalFailed);
  const child = spawn(bin, [url], {stdio:'ignore', detached:true, windowsHide:false, shell:false});
  child.on('error', () => message(ui.externalFailed));
  child.unref();
}

function key(k,raw) {
  // A comment button can create and focus its editor in the same click.
  // Don't let a fast first keystroke run a Viewer shortcut in the meantime.
  if (focusRequest && k !== '\x03') {
    heldKeys.push([k,raw]);
    return;
  }
  if (typing && current && k !== '\x03') {
    if (k === 'escape' || k === '\x1d') typing=false;
    else {
      const event=inputEvent(k,raw);
      if (!event) return;
      const last=inputs.at(-1);
      if (event.text && last?.text) last.text+=event.text;
      else inputs.push(event);
    }
    return void schedule();
  }
  if (['q','\x03','\x04'].includes(k)) return void stop();
  if (k === 'r') return reload();
  if (k === 'o') return openExternal();
  if (!current) return;
  if (k === 't' && current.target.network==='loopback') {
    typing=true;
    notice='';
  } else if ((k === 'n' || k === 'p') && current.target.kind === 'pdf') {
    if (inputs.length < 32) inputs.push({pdf:k === 'n' ? '#next' : '#prev'});
  } else if (k === 'b' || k === 'f') {
    if (inputs.length < 32) inputs.push({history:k === 'b' ? 'back' : 'forward'});
  } else if (k === 'i') {
    showResolution = !showResolution;
    notice = '';
  } else if (k === 'l') {
    if (liveTimer) clearInterval(liveTimer);
    liveTimer = liveTimer ? undefined : setInterval(() => { if (!busy) void schedule(); }, 330);
  } else if (['+', '=', '-', '0'].includes(k)) {
    zoom = k === '0' ? 1 : Math.min(2, Math.max(.5, zoom + (k === '-' ? -.1 : .1)));
    needSize = true;
  } else {
    const delta = {j:108,k:-108,up:-108,down:108,' ':size.height*.84,pagedown:size.height*.84,
      pageup:-size.height*.84, home:-1e8, end:1e8}[k];
    if (!delta) return;
    scroll += delta/zoom;
  }
  schedule();
}

function mouse(event) {
  if (!current || !lastImage || stopping || pending || needSize) return;
  const point = mapPointer(event, size, current.page.viewportSize());
  if (!point) return;
  const last = inputs.at(-1);
  if (point.delta && last?.delta && last.x===point.x && last.y===point.y &&
      Math.sign(point.delta)===Math.sign(last.delta)) last.delta += point.delta;
  else if (point.drag === 'move' && (last?.drag === 'start' || last?.drag === 'move')) {
    last.to = point.to;
  } else if (inputs.length < 32 || point.drag === 'end') {
    if (!point.delta) {
      typing=false;
      if (current.target.network === 'loopback' && (!point.drag || point.drag==='end')) focusRequest = point;
    }
    inputs.push(point);
  }
  void schedule();
}

async function load() {
  resetPage();
  const previous = current;
  current = undefined;
  await previous?.context.close();
  scroll = 0;
  notice = '';
  lastImage = undefined;
  message(ui.rendering);
  const dest = targetFor(cwd, target);
  browser ??= await startBrowser();
  if (stopping) return browser.close();
  current = {...await openPage(browser, dest, viewport(size, zoom), text => {
    notice = text;
    void schedule();
  }), target:dest};
  if (zoom !== 1) await resizePage(current.page,viewport(size,zoom),zoom);
  current.page.on('load', () => {
    clearTimeout(settle);
    settle = setTimeout(schedule, 300);
    void schedule();
  });
  for (const file of current.assets) {
    watchFile(file, {interval:750, persistent:false}, () => {
      clearTimeout(reloadDelay);
      reloadDelay = setTimeout(reload, 180);
    });
  }
  settle = setTimeout(schedule, 850);
}

async function applyInput(input) {
  const {page} = current;
  notice = '';
  if (input.pdf) return page.evaluate(id=>document.querySelector(id)?.click(),input.pdf);
  if (input.history) {
    notice = await navigateHistory(page,input.history) || '';
    return;
  }
  const info = await interact(page,input);
  if (info) notice = info;
  if (input !== focusRequest) return;
  const editable = await hasEditableFocus(page);
  // A newer click may have taken ownership of the buffered keys.
  if (input !== focusRequest) return;
  typing = editable;
  focusRequest = undefined;
  for (const args of heldKeys.splice(0)) key(...args);
}

async function schedule() {
  if (stopping) return;
  needsPaint = true;
  if (busy) return;
  busy = true;
  try {
    while (needsPaint && !stopping) {
      needsPaint = false;
      if (needSize) {
        needSize = false;
        size = dimensions();
        lastImage = undefined;
        if (current && !pending) await resizePage(current.page,viewport(size,zoom),zoom);
      }
      if (pending) {
        pending = false;
        await load();
      }
      if (stopping || pending || !current) continue;
      let moving = Boolean(scroll);
      if (scroll) {
        const dy = scroll;
        scroll = 0;
        await scrollPage(current.page,dy);
      }
      // Refresh after a finite batch. More mouse packets can arrive while
      // Chromium is processing the last wheel event or updating a selection.
      const batch = inputs.splice(0);
      for (const input of batch) {
        if (stopping || pending) break;
        moving = Boolean(input.delta || input.drag === 'start' || input.drag === 'move');
        await applyInput(input);
      }
      if (stopping || pending) continue;
      if (moving || batch.length) {
        clearTimeout(afterInput);
        clearTimeout(settle);
        afterInput = setTimeout(schedule, moving ? 150 : 200);
        if (!moving) settle = setTimeout(schedule, 850);
      }
      if (current.target.kind === 'pdf') {
        await current.page.waitForFunction(()=>document.body.dataset.pdf !== 'busy');
      }
      const png = await current.capture(size,density,moving);
      if (stopping || pending) continue;
      const css = current.page.viewportSize();
      const resolution = showResolution
        ? `PNG ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}  CSS ${css.width}x${css.height}  ${ui.zoom} ${Math.round(zoom*100)}%`
        : '';
      const guide = typing ? ui.input :
        notice || resolution || (await mouseReady ? '' : ui.mouseUnavailable);
      if (stopping) return;
      const live = Boolean(liveTimer);
      if (lastImage?.live === live && lastImage.guide === guide && lastImage.png.equals(png)) continue;
      const frame = imageFrame(png, size, live, guide, current.target.network || current.target.kind);
      if (!stdout.write(frame)) await once(stdout,'drain');
      lastImage = {png,live,guide};
    }
  } catch (error) {
    focusRequest = undefined;
    heldKeys.length = 0;
    clearInterval(liveTimer);
    liveTimer = undefined;
    if (!stopping) {
      const reason = error.code === 'ENOENT' ? ui.missingFile :
        error.message.split('\n')[0].slice(0,128);
      message(reason + '   '+ui.recovery);
    }
  } finally {
    busy = false;
    if (pending && !stopping) setImmediate(schedule);
  }
}

stdout.on('resize', () => {
  clearTimeout(resizeDelay);
  resizeDelay = setTimeout(() => { needSize = true; void schedule(); }, 150);
});
for (const signal of ['SIGTERM','SIGHUP','SIGINT']) process.once(signal, stop);
stdin.on('end', stop);
stdin.setRawMode(true);
const mouseReady = enableMouseInput();
stdin.setEncoding('utf8');
stdin.on('data', decoder(key, mouse));
enter();
void schedule();
