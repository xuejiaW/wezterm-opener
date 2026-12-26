import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import {ui} from './i18n.mjs';

const md = new MarkdownIt({html:false});
const pdfRoot = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const headers = {
  'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff'
};
const style = '<meta charset="utf-8"><style>' +
  'html{color-scheme:light dark}body{margin:0;font:17px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}' +
  'article{max-width:48em;margin:auto;padding:1.6em}h1,h2,h3{line-height:1.25}h1{margin-top:0}' +
  'a{color:light-dark(#0d609b,#90cdff)}blockquote{border-left:4px solid #8888;margin:1em 0;padding-left:1em}' +
  'pre,code{background:#8882;border-radius:.3em}code{padding:0 .2em}pre{padding:1em;overflow:auto}pre code{background:none}' +
  'table{border-collapse:collapse}td,th{padding:.4em .7em;border:1px solid #8886}article img{max-width:100%}' +
  'main{display:grid;place-items:center;min-height:100vh;background:#1c1f23}main img{display:block;cursor:zoom-in}' +
  'nav{display:flex;gap:1em;align-items:center;justify-content:center;padding:.5em}button{padding:.35em 1em}' +
  'canvas{display:block;margin:auto;box-shadow:0 0 0 1px #8886}</style>';

export const isHtml = name => /\.html?$/i.test(name);
export const isImage = name => /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(name);

export function kindOf(name) {
  if (isHtml(name)) return 'html';
  if (/\.(md|markdown)$/i.test(name)) return 'markdown';
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (isImage(name)) return 'image';
  throw new Error(ui.unsupportedType);
}

export async function documentFor(target) {
  const base = {contentType:'text/html; charset=utf-8', headers};
  if (target.kind === 'markdown') {
    const source = await readFile(target.file,'utf8');
    return {...base,body:style+'<article>'+md.render(source)+'</article>'};
  }
  if (target.kind === 'image') {
    return {...base, body:style+'<main><img src="/__image" alt="'+md.utils.escapeHtml(ui.imageAlt)+'"></main>'};
  }
  return {...base,headers:{...headers,'Content-Security-Policy':
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self'; worker-src 'self'; font-src blob:; img-src data: blob:"},
    body:style+'<nav><button id="prev">‹ '+md.utils.escapeHtml(ui.previous)+'</button>'+
      '<span id="count" data-error="'+md.utils.escapeHtml(ui.pdfError)+'"></span>'+
      '<button id="next">'+md.utils.escapeHtml(ui.next)+' ›</button></nav>'+
      '<canvas></canvas><script type="module" src="/reader.mjs"></script>'};
}

// Only serve the viewer code and PDF.js's own runtime assets, never sibling scripts.
export function pdfResource(url, target) {
  if (url === '/document.pdf') return {path:target.file,contentType:'application/pdf'};
  if (url === '/reader.mjs') return {path:fileURLToPath(new URL('./reader.mjs',import.meta.url)),contentType:'text/javascript'};
  if (/^\/build\/pdf(?:\.worker|\.renderer)?\.min\.mjs$/.test(url)) {
    return {path:fileURLToPath(new URL(url.slice(1),pdfRoot)),contentType:'text/javascript'};
  }
  if (/^\/(cmaps|standard_fonts|wasm|iccs)\/[\w-][\w.-]*$/.test(url)) {
    return {path:fileURLToPath(new URL(url.slice(1),pdfRoot))};
  }
}

export async function prepareDocument(page, kind) {
  if (kind === 'pdf') {
    await page.waitForFunction(()=>['ready','error'].includes(document.body.dataset.pdf), null, {timeout:15000});
    if (await page.evaluate(()=>document.body.dataset.pdf === 'error')) throw new Error(ui.pdfError);
  }
  if (kind === 'image') {
    await page.evaluate(async () => {
      const image = document.querySelector('img');
      await image.decode();
      image.onclick = () => {
        image.toggleAttribute('data-natural');
        image.style.cursor = image.hasAttribute('data-natural') ? 'zoom-out' : 'zoom-in';
        window.dispatchEvent(new Event('resize'));
      };
      window.addEventListener('resize',()=>{
        const fit = !image.hasAttribute('data-natural');
        const zoom = window.viewerZoom || 1;
        image.style.maxWidth = fit ? innerWidth*zoom+'px' : 'none';
        image.style.maxHeight = fit ? innerHeight*zoom+'px' : 'none';
      });
      window.dispatchEvent(new Event('resize'));
    });
  }
}
