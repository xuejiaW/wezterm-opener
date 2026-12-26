import {execFileSync} from 'node:child_process';
import path from 'node:path';

const stdout = process.stdout;
export const esc = '\x1b';
export const clean = s => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '');
const row = y => esc + '[' + y + ';1H' + esc + '[2K';

export function dimensions() {
  let cellWidth = 10, cellHeight = 22;
  const cols = Math.max(2, (stdout.columns || 80) - 1);
  // Reserve only the key guide and a final row to avoid terminal scrolling.
  const rows = Math.max(1, (stdout.rows || 32) - 2);
  try {
    const exe = process.platform === 'win32' ? 'wezterm.exe' : 'wezterm';
    const bin = process.env.WEZTERM_EXECUTABLE_DIR ? path.join(process.env.WEZTERM_EXECUTABLE_DIR, exe) : exe;
    const all = JSON.parse(execFileSync(bin, ['cli', '--no-auto-start', 'list','--format','json'],
      {encoding:'utf8', windowsHide: true, timeout: 2000, stdio:['ignore','pipe','ignore']}));
    const pane = all.find(p => String(p.pane_id) === process.env.WEZTERM_PANE);
    if (pane?.size?.pixel_width && pane.size.pixel_height) {
      cellWidth = pane.size.pixel_width / pane.size.cols;
      cellHeight = pane.size.pixel_height / pane.size.rows;
    }
  } catch { /* The CLI isn't required to display an image. */ }
  const scale = Math.max(1, cellHeight / 27, cols * cellWidth / 1920, rows * cellHeight / 1440);
  return {cols,rows,width:Math.round(cols*cellWidth/scale),height:Math.round(rows*cellHeight/scale)};
}

export function viewport(size, zoom) {
  return {width:Math.max(100,Math.round(size.width/zoom)),height:Math.max(80,Math.round(size.height/zoom))};
}

export function enter() {
  stdout.write(esc+'[?1049h'+esc+'[?25l'+esc+'[?1000h'+esc+'[?1006h'+esc+']2;WezTerm Viewer\x07');
}

export function leave() {
  stdout.write(esc+'[?1006l'+esc+'[?1000l'+esc+'[0m'+esc+'[?25h'+esc+'[?1049l');
}

export function message(text) {
  stdout.write(esc+'[2J'+esc+'[H'+esc+'[1;36m Viewer  '+esc+'[0m'+clean(text)+'\r\n');
}

export function imageFrame(png, size, live=false, notice='', kind='html') {
  const {cols, rows} = size;
  const image = row(1)+esc+']1337;File=inline=1;width='+cols+';height='+rows+
    ';preserveAspectRatio=0;doNotMoveCursor=1;size='+png.length+':'+png.toString('base64')+'\x07';
  const guide = notice ? (cols >= 48 ? ' '+clean(notice) : ' O: Browser   B: Back') :
    kind === 'pdf' ? ' P/N pages   +/- zoom   R reload   Q quit' :
    kind === 'image' ? ' Click fit/1:1   +/- zoom   R reload   Q quit' :
    cols >= 64 ? ' 单击  滚轮  +/− 缩放  B 返回  R 刷新  L '+(live?'暂停':'动态')+'  O 外部  Q 关闭' :
    ' Click  +/-  B  R  '+(live?'L:Pause':'L')+'  O  Q';
  return image + row(rows+1) + esc+'[0;36m'+guide.slice(0,cols)+esc+'[0m'+esc+'[H';
}

export function decoder(onKey, onMouse=()=>{}) {
  let pending = '';
  return chunk => {
    pending += chunk;
    while (pending.length) {
      if (pending[0] === esc) {
        if (pending.startsWith(esc+'[<')) {
          const packet = pending.match(/^\x1b\[<(\d{1,3});(\d{1,6});(\d{1,6})([Mm])/);
          if (!packet) {
            if (pending.length < 26 && /^\x1b\[<[0-9;]*$/.test(pending)) break;
            pending = pending.replace(/^\x1b\[<[^Mm]*[Mm]?/, '');
            continue;
          }
          pending = pending.slice(packet[0].length);
          // Handle a press exactly once. The trailing lowercase m is its release.
          const button = Number(packet[1]);
          if (packet[4] === 'M' && [0,64,65].includes(button)) {
            onMouse({col:Number(packet[2]),row:Number(packet[3]),delta:button===0?0:button===64?-1:1});
          }
          continue;
        }
        const sequence = pending.match(/^\x1b(?:\[|O)([0-9;?]*)([a-zA-Z~])/);
        if (!sequence) {
          if (pending.length < 24 && /^\x1b(?:(?:\[|O)[0-9;?]*)?$/.test(pending)) break;
          pending = pending.slice(1);
          continue;
        }
        const key = {A:'up',B:'down',H:'home',F:'end','5~':'pageup','6~':'pagedown','1~':'home','4~':'end'}[sequence[1]+sequence[2]];
        pending = pending.slice(sequence[0].length);
        if (key) onKey(key);
      } else {
        onKey(pending[0].toLowerCase());
        pending = pending.slice(1);
      }
    }
  };
}

// Both the image and the one-based SGR mouse coordinates start at row 1.
// Derive the CSS coordinate from the displayed viewport, including zoom and HiDPI.
export function mapPointer({col,row,delta}, size, viewport) {
  if (col<1 || col>size.cols || row<1 || row>size.rows) return;
  return {
    x: Math.floor((col-.5)*viewport.width/size.cols),
    y: Math.floor((row-.5)*viewport.height/size.rows),
    delta: delta*Math.max(24,Math.round(3*viewport.height/size.rows))
  };
}
