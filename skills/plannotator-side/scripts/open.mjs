#!/usr/bin/env node
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readdirSync, realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {parseArgs, stripVTControlCharacters} from 'node:util';
import {cli, listPanes} from '../../../viewer/src/wezterm.mjs';

const viewer = fileURLToPath(new URL('../../../viewer/src/viewer.mjs', import.meta.url));

function connections() {
  const env = process.env;
  const list = env => listPanes(env).map(pane => ({env,pane}));
  try { return list(env); }
  catch (error) {
    // Codex can outlive the GUI that supplied its socket and pane ID.
    if (process.platform !== 'win32' || error.code === 'ENOENT') throw error;
    const dir = path.join(homedir(),'.local','share','wezterm');
    return readdirSync(dir).filter(name => /^gui-sock-\d+$/.test(name)).flatMap(name => {
      const fresh = {...env, WEZTERM_UNIX_SOCKET:path.join(dir,name)};
      delete fresh.WEZTERM_PANE;
      try { return list(fresh); } catch { return []; }
    });
  }
}

export function selectPane(entries, id, cwd = process.cwd()) {
  const exact = entries.filter(({env,pane}) => String(pane.pane_id) === (id ?? env.WEZTERM_PANE));
  if (exact.length === 1) return exact[0];
  if (id === undefined) {
    const local = entries.filter(({pane}) => {
      if (!pane.is_active || !pane.cwd) return false;
      try { return path.relative(cwd,fileURLToPath(pane.cwd)) === ''; } catch { return false; }
    });
    if (local.length === 1) return local[0];
  }
  throw new Error('Cannot identify the source WezTerm pane. Check the socket and specify --pane-id.');
}

export function sessionUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(url.hostname) ||
      !url.port || url.username || url.password) throw new Error('Expected a local Plannotator URL with a port.');
  return url.href;
}

async function main() {
  const {values} = parseArgs({options:{url:{type:'string'},'pane-id':{type:'string'},stdin:{type:'boolean'}}});
  const {env,pane} = selectPane(connections(),values['pane-id']);
  const open = address => {
    const id = cli(env,['split-pane','--pane-id',String(pane.pane_id),'--right','--percent','45',
      '--',process.execPath,viewer,sessionUrl(address)]);
    console.error('Plannotator opened in WezTerm pane '+id);
    return id;
  };
  if (values.url) return open(values.url);

  const child = spawn('plannotator',['last','--browser','none','--json',...(values.stdin ? ['--stdin'] : [])],
    {windowsHide:true,stdio:[values.stdin ? 'inherit' : 'ignore','inherit','pipe']});
  const closed = once(child,'close').catch(error => [1,error]);
  let id, missingSince, timer;
  const lines = createInterface({input:child.stderr});
  try {
    for await (const line of lines) {
      console.error(line);
      const ready = stripVTControlCharacters(line).match(/^\s*Plannotator session ready:\s+(\S+)/);
      if (id || !ready) continue;
      id = open(ready[1]);
      // Q closes the terminal program without submitting the web form. Give
      // pending feedback time to arrive before ending only our own server.
      timer = setInterval(() => {
        try {
          if (listPanes(env).some(p => String(p.pane_id) === id)) { missingSince = undefined; return; }
          missingSince ??= Date.now();
          if (Date.now()-missingSince >= 5000) child.kill();
        } catch { /* A transient CLI failure is not a dismissal. */ }
      }, 2500);
    }
    const [code,signal] = await closed;
    if (signal instanceof Error) throw signal;
    if (child.killed) console.log(JSON.stringify({decision:'dismissed'}));
    else process.exitCode = code ?? 1;
  } finally {
    clearInterval(timer);
    if (child.exitCode === null && !child.killed) child.kill();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
