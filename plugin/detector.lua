local wezterm = require 'wezterm'
local M = {}
local windows = wezterm.target_triple:find('windows') ~= nil
local prefix = 'wez-open:'

-- Quoted paths may contain spaces. Do not match the tail of an http(s) URL.
function M.rules()
  local path = [=[(?:[a-z]:)?[\\/\p{L}\p{M}\p{N}_@+~.\-]]=]
  local tail = [=[\.[a-z0-9][a-z0-9_+-]{0,19}(?::\d+(?::\d+)?)?]=]
  return {
    { regex = [=[(?i)["'(（<\x60](]=] .. path .. [=[(?:[\\/\p{L}\p{M}\p{N}_@+~. \-]*)]=] ..
        tail .. [=[)["')）>\x60]]=], format = prefix .. '$1', highlight = 1 },
    { regex = [=[(?i)(?:^|[\s(（"'<>|\x60])(]=] .. path .. '+' .. tail ..
        [=[)(?=$|[\s)）"'<>.,，。:：;；!?！？\x60])]=], format = prefix .. '$1', highlight = 1 },
  }
end

function M.web_url(text)
  if type(text) ~= 'string' or #text > 8192 or text:find('[%s%c\\]') then return end
  local authority = text:lower():match('^https?://([^/?#]+)')
  if authority and not authority:find('@',1,true) then return text end
end

function M.local_path(uri)
  if type(uri) ~= 'string' then return end
  if uri:sub(1, #prefix) == prefix then return uri:sub(#prefix+1) end
  if not uri:lower():match('^file://') then return end
  local host, path = uri:match('^%a+://([^/]*)(/[^?#]*)')
  if not path or (host ~= '' and host:lower() ~= 'localhost') then return end
  return (path:gsub('%%(%x%x)', function(hex) return string.char(tonumber(hex, 16)) end))
end

local function native(path)
  if windows then return (path:gsub('\\','/'):gsub('^/(%a:/)', '%1')) end
  return path
end

function M.cwd(pane)
  if pane:get_domain_name() ~= 'local' then return end
  local url = pane:get_current_working_dir()
  if url and url.scheme == 'file' and url.file_path then
    local dir = native(url.file_path)
    if dir ~= '' and not dir:match('^//') then return dir end
  end
end

function M.parse(cwd, text)
  if not text or #text > 4096 or text:find('%c') then return end
  text = text:match('^%s*(.-)%s*$')
  text = text:match('^"(.*)"$') or text:match("^'(.*)'$") or text
  if text:lower():match('^file://') then
    text = M.local_path(text)
    if not text or text:find('%c') then return end
  end
  local file, line, column = text:match('^(.-):(%d+):(%d+)$')
  if not file then file, line = text:match('^(.-):(%d+)$') end
  file = native(file or text)
  if file:match('^~/') then file = native(wezterm.home_dir) .. file:sub(2) end
  if file == '' or file:match('^[/\\][/\\]') or file:match('/$') then return end
  local drive = windows and file:match('^%a:/')
  local body = drive and file:sub(4) or file
  if body:find(':',1,true) or body:find('[*?"<>|]') then return end
  if windows then
    for part in body:gmatch('[^/]+') do
      local base = part:lower():match('^[^.]*'):gsub(' +$', '')
      if base:match('^com%d$') or base:match('^lpt%d$') or base == 'con' or base == 'prn'
          or base == 'aux' or base == 'nul' then return end
    end
    if not drive and file:match('^/') then return end
  end
  if not drive and not file:match('^/') then
    file = cwd:gsub('/+$', '') .. '/' .. file:gsub('^%./', '')
  end
  return {file = file, cwd = cwd, line = line, column = column}
end

function M.exists(file)
  local handle = io.open(file, 'rb')
  if handle then
    local _, err = handle:read(0)
    handle:close()
    return not err
  end
  -- Lua's Windows CRT may not open non-ASCII names. WezTerm uses wide paths.
  if windows and file:find('[\128-\255]') then
    local dir, name = file:match('^(.*/)([^/]+)$')
    local ok, paths = pcall(wezterm.read_dir, dir)
    if ok then
      for _, path in ipairs(paths) do
        if path:match('[^/\\]+$') == name then return true end
      end
    end
  end
  return false
end

return M
