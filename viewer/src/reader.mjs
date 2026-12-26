// Runs inside the isolated document, not in Node.
import * as pdfjs from '/build/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/build/pdf.worker.min.mjs';
pdfjs.GlobalWorkerOptions.rendererSrc = '/build/pdf.renderer.min.mjs';

const canvas = document.querySelector('canvas');
const prev = document.querySelector('#prev');
const next = document.querySelector('#next');
const count = document.querySelector('#count');
let pdf, index = 1;
const fail = () => {
  count.textContent = 'Cannot display PDF';
  document.body.dataset.pdf = 'error';
};

function fit() {
  canvas.style.width = Math.max(64,(innerWidth - 12)*(window.viewerZoom || 1))+'px';
}
async function show(number) {
  if (number < 1 || number > pdf.numPages || document.body.dataset.pdf === 'busy') return;
  document.body.dataset.pdf = 'busy';
  prev.disabled = next.disabled = true;
  const page = await pdf.getPage(number);
  const {width,height} = page.getViewport({scale:1});
  const scale = Math.min(2400/width, 5000/height, Math.sqrt(9e6/(width*height)));
  const viewport = page.getViewport({scale});
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  fit();
  await page.render({canvasContext:canvas.getContext('2d'), viewport}).promise;
  page.cleanup();
  index = number;
  count.textContent = index+' / '+pdf.numPages;
  prev.disabled = index === 1;
  next.disabled = index === pdf.numPages;
  window.scrollTo(0,0);
  document.body.dataset.pdf = 'ready';
}
window.addEventListener('resize',fit);
prev.onclick = () => show(index-1).catch(fail);
next.onclick = () => show(index+1).catch(fail);
try {
  const task = pdfjs.getDocument({
    url:'/document.pdf', cMapUrl:'/cmaps/', cMapPacked:true, standardFontDataUrl:'/standard_fonts/',
    wasmUrl:'/wasm/', iccUrl:'/iccs/', isEvalSupported:false, disableRange:true,
  });
  task.onPassword = () => { fail(); void task.destroy(); };
  pdf = await task.promise;
  await show(1);
} catch { fail(); }
