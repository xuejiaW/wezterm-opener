# wezterm-opener

Click a file in WezTerm to edit it in a new Neovim pane, render it next to
your shell, or send it to an external app. The Lua opener works without Node,
a browser or a coding agent. [中文使用说明](USAGE.zh-CN.md)

## Install

Clone this repository to a trusted directory. In `wezterm.lua`, after setting
your key and mouse bindings and before `return config`, add:

```lua
local root = wezterm.home_dir .. '/Github/wezterm-opener' -- change to your checkout
local opener = dofile(root .. '/plugin/init.lua')
opener.apply_to_config(config, {
  root = root,
  split = { direction = 'Right', size = 0.45 },
})
```

This uses a local checkout. On Windows you can use forward slashes, e.g.
`D:/Github/wezterm-opener`. Reload the configuration after installing any apps.
The [example WezTerm configuration](https://github.com/xuejiaW/WezTermConfig)
already calls the plugin when a checkout is present. Do not install it twice.

## Open files and web links

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| Open with the OS or default browser | Ctrl+click | Cmd+click |
| Open a file or HTTP(S) URL using its first matching rule | Ctrl+Shift+click | Cmd+Shift+click |
| Pick an app for the link under the pointer | Ctrl+Alt+click | Cmd+Option+click |
| Open with… for selected text, or browse files when nothing is selected | Ctrl+Alt+O | Cmd+Option+O |
| Choose a split in the direction menu | V right, S below, H left, K above | same |
| Cancel the picker | Esc | Esc |

The last two rows apply only while the menu is open. For a path with spaces
select the full text or enclose it in quotes. Both relative and absolute paths,
local file URIs, and `src/main.cpp:12:3` are accepted. Only local panes with a
known working directory are supported. Terminal links require a file extension
or an explicit file URI. The click menu also works on links with display
labels. If the terminal application captures the mouse, try holding Shift
as well as Ctrl+Alt.

Markdown and source files default to Neovim. Images, local HTML and PDFs default
to the optional Viewer. Unknown types or missing default apps bring up a menu.
Each terminal launch splits the source pane afresh. Existing panes are never
searched, reused or closed. VS Code and the OS association do not split.
Use the launched application's own exit command.

## Configure

```lua
opener.apply_to_config(config, {
  root = root,
  split = { direction = 'Bottom', size = 0.4, top_level = false },
  openers = {
    edit = { label = 'Helix', pane = { 'hx', '{file}' } },
    other = { label = 'External editor', external = { 'code', '{file}' } },
  },
  mime_types = { mdx = 'text/markdown' },
  rules = {
    { url = 'https://github.com/**', use = { 'viewer', 'browser' } },
    { url = 'https://**', use = { 'browser', 'viewer' } },
    { url = '*.md', use = { 'nvim', 'viewer', 'vscode', 'system' } },
    { mime = 'text/html', use = { 'viewer', 'edit' } },
    { mime = 'text/*', use = { 'edit', 'other' } },
    { mime = 'image/*', use = { 'viewer', 'system' } },
    { mime = 'application/pdf', use = { 'viewer', 'system' } },
    { url = '*', use = { 'system', 'edit' }, ask = true },
  },
})
```

- `openers` adds to or overrides the detected `nvim`, `vscode`, `viewer` and
  `system` entries. The `browser` entry uses the OS handler for web links.
  Set an entry to `false` to hide it. Programs are passed an
  argument array. No shell expansion occurs. Use executable paths, especially
  on Windows where a shell alias or batch script may not work.
- Placeholders are `{file}` (absolute path), `{line}` and `{column}` (default 1).
  The built-in Neovim command jumps to the specified line. Custom apps can use
  both coordinates. A `system = true` entry delegates to the OS.
- Supplying `rules` replaces the [default rules](plugin/resolver.lua). The first
  matching rule wins. A string or ordered list in `use` names the openers.
  `ask = true` always prompts. Otherwise the first entry is the default.
- Rules use a small case-insensitive glob subset. `*` and `?` stay within a path
  segment and `**` crosses slashes. A pattern containing `/` matches the full
  slash-separated path, others match the basename. MIME values are inferred
  from extensions, without inspecting file contents. Both tests must pass if
  supplied together. The syntax is inspired by Yazi. It does not read Yazi TOML.
- Only rules beginning with `http://` or `https://` handle web URLs. They
  match the full address, including path, query and fragment. The fallback
  order is Viewer then browser. `{file}` receives the complete URL as one argument.
- Set `bindings = false` to provide your own mouse and key bindings. Use
  `wezterm.action.EmitEvent 'opener-choose'` for the picker. The plugin does
  not change editor shortcuts. Check conflicts with `wezterm show-keys`.

## Optional Viewer

Use Node.js 24 LTS (minimum 22.13 for PDF.js) and installed Chrome or Edge.
From the checkout:

```sh
cd viewer
npm ci --omit=optional --ignore-scripts
node src/viewer.mjs "demo/海岸 预览.html"
# Optional: put the standalone command on your PATH
npm link --ignore-scripts
wezterm-viewer ../README.md
```

The viewer uses a fresh headless browser per pane and displays screenshots
using WezTerm's inline image protocol. No browser launches when you open
Neovim. The main file and initial local assets are watched for changes.

- **All** — scroll with the wheel or J/K, zoom with +/-/0, R reloads, Q exits.
  Keyboard scrolling targets the scrollable document under the center of the pane.
- **Image** — click to toggle between fit and natural size.
- **PDF** — P/N move between pages. PDF.js runs in Chromium. Encrypted files
  and form editing are unsupported.
- **HTML** — click controls or local links, B goes back, F goes forward, L toggles periodic
  redraw, O opens the original in a browser on Windows/macOS. The standalone
  viewer also accepts public and loopback HTTP(S) URLs.
- **Markdown** — inline HTML is escaped. Local image references must stay
  inside the document directory.

### Viewer language

Viewer controls, help and error messages default to English. Set
`WEZTERM_VIEWER_LANG=zh-CN` for Simplified Chinese. Unknown values fall back
to English. For example, from the checkout root in PowerShell, run

```powershell
$env:WEZTERM_VIEWER_LANG = 'zh-CN'
node viewer/src/viewer.mjs --help
```

For panes created by WezTerm, set the variable in the environment that starts
WezTerm or in `config.set_environment_variables`. New Viewer processes pick up
the setting. It leaves Chromium's language and the document's contents unchanged.
The Chinese demo exercises Unicode filenames, text and spaces in paths.

### Resolution and zoom

Press **I** to show or hide the PNG resolution, CSS viewport and zoom level.
Viewer renders at the physical pixel dimensions of the image area by default.
For example, a 1649 × 1924 image can display a 1203 × 1404 CSS viewport.
Zoom changes the layout size while the output still fills the same pixel area.
While scrolling or dragging, Viewer can show the browser's unscaled viewport
to update the selection or scroll position more often. After 150 ms of
inactivity it requests a fresh frame at the configured resolution.
If the WezTerm CLI cannot report pane metrics, Viewer estimates 10 × 22 pixels per cell.

To trade detail for speed, set `WEZTERM_VIEWER_RENDER_SCALE` before launching
Viewer. A value of `0.75` renders at 75% of each dimension. Values above 1
supersample and can slow down scrolling. The range is 0.5–2, with a default
of 1. The variable must be present in the launching process. For example,
to try a lower resolution in a PowerShell session:

```powershell
$env:WEZTERM_VIEWER_RENDER_SCALE = '0.75'
wezterm-viewer .\report.html
Remove-Item Env:WEZTERM_VIEWER_RENDER_SCALE
```

On Windows, Viewer calls Windows PowerShell once at startup to enable VT
input on the current console handle. If that fails, the status line warns that
mouse input is unavailable. Keyboard shortcuts still work. Release click
modifiers before interacting with the page.

### Web links and local apps

Open only trusted files and links. The viewer starts an isolated browser
context without your usual profile. Local HTML runs scripts offline with
assets restricted to supported files under the document directory (32 MiB
per file). For public URLs the viewer requests read-only pages and assets.
Use your normal browser for sign-in, interactive forms, downloads or sites
that require third-party navigation. URL filters are not a network sandbox.

For local apps, open `http://localhost:PORT/`, `127.0.0.1` or `[::1]` with an
HTTP(S) scheme. The app can use same-origin GET, HEAD, POST, event streams and
WebSockets. Drag to select text. Clicking an editable field or a button that
focuses one enters typing mode automatically. Press Esc to return to Viewer
shortcuts. T still enables typing manually for custom editors. Press L
to periodically refresh the display of changing content.

### Plannotator in a right split

With Viewer installed and `plannotator` and `wezterm` on PATH, link the bundled
skill from the checkout root into your Codex skills directory. In PowerShell on
Windows with the default Codex home, run

```powershell
New-Item -ItemType Junction -Path "$HOME/.codex/skills/plannotator-side" -Target "$PWD/skills/plannotator-side"
```

On macOS or Linux, use `ln -s "$PWD/skills/plannotator-side" ~/.codex/skills/`.
Keep the link so the helper can find this checkout's Viewer. In Codex inside
WezTerm, invoke **`$plannotator-side`** to annotate the latest reply. It runs
`plannotator last --browser none --json`, opens the session in a new 45% right
split and waits for feedback. Plannotator's usual browser preference is unchanged.
Save your comment and use **Send Feedback** before pressing Q. Closing the
split without sending cancels the session started by this helper after a short grace period.

For manual use, Ctrl+Shift+click (Cmd+Shift+click on macOS) the local URL from
`plannotator last --browser none`.
To attach the helper to an existing local session, pass `--url <URL>` to
`node skills/plannotator-side/scripts/open.mjs`. The original process still receives
the feedback. Use `--pane-id <ID>` if the source pane is ambiguous.

## Test

Put both `wezterm` and `wezterm-mux-server` on PATH. On macOS they are in
`/Applications/WezTerm.app/Contents/MacOS` for a standard installation.
Run `wezterm --config-file /absolute/path/to/tests/smoke.lua show-keys` and check
for `Opener tests passed` and `opener-choose`. Install the Viewer dependencies
above and run `npm test` in `viewer/`.

[GitHub Actions](.github/workflows/test.yml) runs both checks on Windows and
macOS with Node.js 24. Tests use headless Chromium and isolated WezTerm panes.
The sidebar test runs the skill's `--url` command against a temporary local editor.
To check the installed Plannotator separately, open a sample reply, drag to
select text, add a comment and verify that sending it returns the original text.
