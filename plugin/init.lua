local wezterm = require 'wezterm'
local act = wezterm.action
local M = {}

local function notify(w,text)
  w:toast_notification('WezTerm Opener',text,nil,4500)
end

local function bind(config, primary)
  local mouse = config.mouse_bindings or {}
  for _,mods in ipairs({primary,primary .. '|SHIFT'}) do
    for _,phase in ipairs({'Down','Up'}) do
      local bound = false
      for _,entry in ipairs(mouse) do
        local event = entry.event[phase]
        if event and event.button == 'Left' and event.streak == 1 and entry.mods == mods
            and not entry.mouse_reporting then bound = true end
      end
      if not bound then
        table.insert(mouse, {event={[phase]={button='Left',streak=1}},mods=mods,
          action=phase == 'Down' and act.Nop or act.OpenLinkAtMouseCursor})
      end
    end
  end
  config.mouse_bindings = mouse
  local keys, mods = config.keys or {}, primary .. '|ALT'
  for _,entry in ipairs(keys) do
    if entry.key == 'o' and entry.mods == mods then return end
  end
  table.insert(keys,{key='o',mods=mods,action=act.EmitEvent 'opener-choose'})
  config.keys = keys
end

function M.apply_to_config(config, opts)
  opts = opts or {}
  local root = assert(opts.root, 'Set root to the wezterm-opener checkout')
  local function module(name) return dofile(root .. '/plugin/' .. name .. '.lua') end
  local detector, resolver = module('detector'), module('resolver')
  local launcher, picker = module('launcher'), module('picker')
  local apps = launcher.defaults(root)
  for id,app in pairs(opts.openers or {}) do apps[id] = app end
  local rules = opts.rules or resolver.defaults
  local split = opts.split or {}
  local function open(w,p,text,interactive)
    local cwd = detector.cwd(p)
    if not cwd then return notify(w,'Open files in a local pane with a working directory.') end
    local request = detector.parse(cwd,text)
    if not request or not detector.exists(request.file) then return notify(w,'Local file not found or unsupported path.') end
    local ids, ask = resolver.resolve(request.file,rules,opts.mime_types)
    local choices = {}
    for _,id in ipairs(ids) do
      local app = apps[id]
      if app then
        table.insert(choices,{id=id,label=(app.label or id) .. (app.pane and '  ·  pane' or '  ·  external')})
      end
    end
    if #choices == 0 then return notify(w,'No available opener for this file.') end
    local function launch(win,source,id,direction)
      local ok,err = pcall(launcher.launch,source,apps[id],request,split,direction)
      if not ok then notify(win,tostring(err)) end
    end
    -- Never silently send a file to another application if its default is missing.
    if not interactive and not ask and apps[ids[1]] then return launch(w,p,ids[1]) end
    picker.application(w,p,request,choices,apps,launch)
  end
  local links = config.hyperlink_rules or wezterm.default_hyperlink_rules()
  for _,rule in ipairs(detector.rules()) do table.insert(links,rule) end
  config.hyperlink_rules = links
  wezterm.on('open-uri',function(w,p,uri)
    local path = detector.local_path(uri)
    if not path or path:match('[/\\]$') then return end
    open(w,p,path,false)
    return false
  end)
  wezterm.on('opener-choose',function(w,p)
    local cwd = detector.cwd(p)
    if not cwd then return notify(w,'Select a local pane first.') end
    local selected = w:get_selection_text_for_pane(p)
    if selected and selected ~= '' then return open(w,p,selected,true) end
    picker.files(w,p,cwd,function(win,source,path) open(win,source,path,true) end)
  end)
  if opts.bindings ~= false then
    bind(config,opts.primary or (wezterm.target_triple:find('apple') and 'CMD' or 'CTRL'))
  end
end

return M
