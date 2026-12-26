local wezterm = require 'wezterm'
local windows = wezterm.target_triple:find('windows') ~= nil
local M = {}

local function binary(name, extra)
  local dirs = {}
  local sep = windows and ';' or ':'
  for dir in (os.getenv('PATH') or ''):gmatch('[^' .. sep .. ']+') do
    if dir:match('^/') or dir:match('^%a:[/\\]') then table.insert(dirs, dir) end
  end
  for _,dir in ipairs(extra) do table.insert(dirs, dir) end
  for _,dir in ipairs(dirs) do
    local exe = dir .. '/' .. name .. (windows and '.exe' or '')
    local f = io.open(exe, 'rb')
    if f then f:close(); return exe end
  end
end

function M.defaults(root)
  local brew = {'/opt/homebrew/bin','/usr/local/bin','/usr/bin'}
  local programs = os.getenv('ProgramFiles') or 'C:/Program Files'
  local localApps = (os.getenv('LOCALAPPDATA') or '') .. '/Programs'
  local nvim = binary('nvim', windows and {programs .. '/Neovim/bin'} or brew)
  local node = binary('node', windows and {programs .. '/nodejs', localApps .. '/nodejs'} or brew)
  local code = binary(windows and 'Code' or 'code', windows and {
    localApps .. '/Microsoft VS Code', programs .. '/Microsoft VS Code'
  } or {'/Applications/Visual Studio Code.app/Contents/Resources/app/bin','/usr/local/bin','/usr/bin'})
  local apps = {system={label='System default', system=true},browser={label='Browser',system=true}}
  if nvim then apps.nvim = {label='Neovim', pane={nvim, '+{line}', '--', '{file}'}} end
  if code then apps.vscode = {label='VS Code', external={code,'{file}'}} end
  if node then
    local installed = true
    for _,dep in ipairs({'playwright-core','pdfjs-dist','markdown-it'}) do
      local f = io.open(root .. '/viewer/node_modules/' .. dep .. '/package.json','rb')
      if f then f:close() else installed = false end
    end
    if installed then
      apps.viewer = {label='Viewer', pane={node, root .. '/viewer/src/viewer.mjs','{file}'}}
    end
  end
  return apps
end

function M.launch(pane, app, request, split, direction)
  if app.system then return wezterm.open_with(request.file) end
  local argv = {}
  local args = {file=request.file, line=request.line or '1', column=request.column or '1'}
  for _, arg in ipairs(app.pane or app.external) do
    if arg ~= '+{line}' or request.line then
      table.insert(argv, (arg:gsub('{(%w+)}', args)))
    end
  end
  if app.external then return wezterm.background_child_process(argv) end
  return pane:split {
    args=argv, cwd=request.cwd, direction=direction or split.direction or 'Right',
    size=split.size or 0.45, top_level=split.top_level or false,
  }
end
return M
