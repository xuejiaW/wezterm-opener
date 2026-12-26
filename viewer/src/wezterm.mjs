import {execFileSync} from 'node:child_process';
import path from 'node:path';

// Both the Viewer and the sidebar must query the mux that owns the source pane.
export function cli(env, args, timeout=5000) {
  const exe = process.platform === 'win32' ? 'wezterm.exe' : 'wezterm';
  const bin = env.WEZTERM_EXECUTABLE_DIR ? path.join(env.WEZTERM_EXECUTABLE_DIR,exe) : exe;
  return execFileSync(bin, ['cli','--no-auto-start',...args], {
    env, encoding:'utf8', timeout, windowsHide:true, stdio:['ignore','pipe','pipe']
  }).trim();
}

export function listPanes(env = process.env) {
  return JSON.parse(cli(env,['list','--format','json'],2000));
}
