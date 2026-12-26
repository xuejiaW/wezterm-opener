import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';
import {ui} from './i18n.mjs';

const stdout = process.stdout;
export const esc = '\x1b';
export const clean = s => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '');
const row = y => esc + '[' + y + ';1H' + esc + '[2K';

// Call after stdin.setRawMode(true). ConPTY otherwise consumes SGR mouse
// packets as Win32 mouse records, which libuv's TTY reader ignores.
// The child inherits only this pane's input handle. No file names or user
// commands are interpolated. Leaving raw mode clears the VT input flag.
export async function enableMouseInput() {
  if (process.platform !== 'win32') return true;
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -Name Input -Namespace WezViewer -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int id);
[DllImport("kernel32.dll")] public static extern bool GetConsoleMode(IntPtr handle, out uint mode);
[DllImport("kernel32.dll")] public static extern bool SetConsoleMode(IntPtr handle, uint mode);
'@
$handle = [WezViewer.Input]::GetStdHandle(-10)
[uint32]$mode = 0
if (![WezViewer.Input]::GetConsoleMode($handle, [ref]$mode)) { exit 1 }
if (![WezViewer.Input]::SetConsoleMode($handle, ($mode -bor 0x0200))) { exit 1 }
`;
  try {
    // A cold Windows PowerShell process can take several seconds to compile Add-Type.
    const child = spawn(shell, ['-NoLogo','-NoProfile','-NonInteractive','-Command',script],
      {stdio:['inherit','ignore','ignore'],timeout:12000});
    const [code] = await once(child,'close');
    return code === 0;
  } catch {
    return false;
  }
}

export function dimensions() {
  let metrics;
  try {
    const exe = process.platform === 'win32' ? 'wezterm.exe' : 'wezterm';
    const bin = process.env.WEZTERM_EXECUTABLE_DIR ? path.join(process.env.WEZTERM_EXECUTABLE_DIR, exe) : exe;
    const all = JSON.parse(execFileSync(bin, ['cli', '--no-auto-start', 'list','--format','json'],
      {encoding:'utf8', windowsHide: true, timeout: 2000, stdio:['ignore','pipe','ignore']}));
    metrics = all.find(p => String(p.pane_id) === process.env.WEZTERM_PANE)?.size;
  } catch { /* The CLI isn't required to display an image. */ }
  return paneSize(stdout.columns || 80, stdout.rows || 32, metrics);
}

export function paneSize(columns, lines, metrics) {
  // Reserve one column, the guide, and a final row to prevent scrolling.
  const cols = Math.max(2, columns - 1);
  const rows = Math.max(1, lines - 2);
  const cellWidth = metrics?.cols > 0 && metrics.pixel_width > 0 ? metrics.pixel_width / metrics.cols : 10;
  const cellHeight = metrics?.rows > 0 && metrics.pixel_height > 0 ? metrics.pixel_height / metrics.rows : 22;
  const pixelWidth = Math.round(cols * cellWidth);
  const pixelHeight = Math.round(rows * cellHeight);
  // Keep the original CSS layout and font size. The PNG uses physical pixels.
  const scale = Math.max(1, cellHeight / 27, pixelWidth / 1920, pixelHeight / 1440);
  return {cols,rows,pixelWidth,pixelHeight,
    width:Math.round(pixelWidth/scale),height:Math.round(pixelHeight/scale)};
}

export function viewport(size, zoom) {
  return {width:Math.max(100,Math.round(size.width/zoom)),height:Math.max(80,Math.round(size.height/zoom))};
}

export function enter() {
  stdout.write(esc+'[?1049h'+esc+'[?25l'+esc+'[?1002h'+esc+'[?1006h'+esc+']2;WezTerm Viewer\x07');
}

export function leave() {
  stdout.write(esc+'[?1006l'+esc+'[?1002l'+esc+'[0m'+esc+'[?25h'+esc+'[?1049l');
}

export function message(text) {
  stdout.write(esc+'[2J'+esc+'[H'+esc+'[1;36m Viewer  '+esc+'[0m'+clean(text)+'\r\n');
}

// The two catalogs use single-cell Latin text and double-cell Han characters
// and fullwidth punctuation. Do not let a translated guide wrap the pane.
function fitGuide(text, columns) {
  let result = '';
  for (const char of text) {
    columns -= /[\p{Script=Han}\u3000-\u303f\uff01-\uff60]/u.test(char) ? 2 : 1;
    if (columns < 0) break;
    result += char;
  }
  return result;
}

export function imageFrame(png, size, live=false, notice='', kind='html') {
  const {cols, rows} = size;
  const image = row(1)+esc+']1337;File=inline=1;width='+cols+';height='+rows+
    ';preserveAspectRatio=0;doNotMoveCursor=1;size='+png.length+':'+png.toString('base64')+'\x07';
  const state = live ? ui.pause : ui.live;
  const full = ui.webGuide.replace('{live}',state);
  const guide = notice ? clean(notice) :
    kind === 'loopback' ? ui.localGuide :
    kind === 'pdf' ? ui.pdfGuide :
    kind === 'image' ? ui.imageGuide :
    fitGuide(full,cols-1) === full ? full : ui.shortGuide.replace('{live}',state);
  return image + row(rows+1) + esc+'[0;36m'+fitGuide(' '+guide,cols)+esc+'[0m'+esc+'[H';
}

export function decoder(onKey, onMouse=()=>{}) {
  let pending = '', down, moved, escapeTimer;
  return chunk => {
    clearTimeout(escapeTimer);
    pending += chunk;
    while (pending.length) {
      if (pending[0] === esc) {
        if (pending === esc) {
          escapeTimer = setTimeout(()=>{pending=''; onKey('escape');},60);
          break;
        }
        if (pending.startsWith(esc+'[<')) {
          const packet = pending.match(/^\x1b\[<(\d{1,3});(\d{1,6});(\d{1,6})([Mm])/);
          if (!packet) {
            if (pending.length < 26 && /^\x1b\[<[0-9;]*$/.test(pending)) break;
            pending = pending.replace(/^\x1b\[<[^Mm]*[Mm]?/, '');
            continue;
          }
          pending = pending.slice(packet[0].length);
          const button = Number(packet[1]);
          const point = {col:Number(packet[2]),row:Number(packet[3]),delta:0};
          if (button===0 && packet[4]==='M') {
            if (moved) onMouse({...down,to:moved,drag:'end'});
            down=point;
            moved=undefined;
          } else if (down && button===32 && packet[4]==='M') {
            const last = moved || down;
            if (last.col!==point.col || last.row!==point.row) {
              onMouse({...down,to:point,drag:moved?'move':'start'});
              moved=point;
            }
          } else if (down && packet[4]==='m' && (button===0 || button===3)) {
            if (moved) onMouse({...down,to:point,drag:'end'});
            else if (down.col!==point.col || down.row!==point.row) onMouse({...down,to:point});
            else onMouse(down);
            down=undefined;
            moved=undefined;
          } else if (packet[4]==='M' && [64,65].includes(button)) {
            onMouse({...point,delta:button===64?-1:1});
          }
          continue;
        }
        const sequence = pending.match(/^\x1b(?:\[|O)([0-9;?]*)([a-zA-Z~])/);
        if (!sequence) {
          if (pending.length < 24 && /^\x1b(?:(?:\[|O)[0-9;?]*)?$/.test(pending)) break;
          pending = pending.slice(1);
          continue;
        }
        const key = {A:'up',B:'down',C:'right',D:'left',H:'home',F:'end','3~':'delete','5~':'pageup','6~':'pagedown','1~':'home','4~':'end'}[sequence[1]+sequence[2]];
        pending = pending.slice(sequence[0].length);
        if (key) onKey(key);
      } else {
        const raw = String.fromCodePoint(pending.codePointAt(0));
        onKey(raw.toLowerCase(),raw);
        pending = pending.slice(raw.length);
      }
    }
  };
}

// Both the image and the one-based SGR mouse coordinates start at row 1.
// Derive the CSS coordinate from the displayed viewport, including zoom and HiDPI.
export function mapPointer({col,row,delta,to,drag}, size, viewport) {
  if (col<1 || col>size.cols || row<1 || row>size.rows) return;
  const point = {
    x: Math.floor((col-.5)*viewport.width/size.cols),
    y: Math.floor((row-.5)*viewport.height/size.rows),
    delta: delta*Math.max(24,Math.round(3*viewport.height/size.rows))
  };
  if (to) {
    // A release over the guide must still release Chromium's mouse button.
    if (drag) {
      point.drag = drag;
      to = {...to,col:Math.max(1,Math.min(to.col,size.cols)),row:Math.max(1,Math.min(to.row,size.rows))};
    }
    point.to = mapPointer(to,size,viewport);
    if (!point.to) return;
  }
  return point;
}
