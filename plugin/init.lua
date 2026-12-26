local wezterm = require 'wezterm'
local act = wezterm.action
local M = {}

local function notify(w,text)
  w:toast_notification('WezTerm Opener',text,nil,4500)
end

-- OpenLinkAtMouseCursor resolves both printed paths and OSC 8 link labels.
-- Record the gesture for one open-uri event, including in mouse-reporting TUIs.
local function gestureKey(pane)
  return 'opener-click-' .. tostring(pane:pane_id())
end

-- WezTerm accepts aliases and arbitrary modifier order in user bindings.
local aliases = {CMD='SUPER', WIN='SUPER', OPT='ALT', META='ALT'}
local function modifiers(value)
  local parts = {}
  for key in (value or ''):upper():gmatch('[^|%s]+') do
    parts[#parts+1] = aliases[key] or key
  end
  table.sort(parts)
  return table.concat(parts,'|')
end

local function bind(config, primary)
  local mouse = config.mouse_bindings or {}
  local function bindButton(phase, mods, reporting, action)
    local chord = modifiers(mods)
    for _,entry in ipairs(mouse) do
      local event = entry.event[phase]
      if event and event.button == 'Left' and event.streak == 1 and modifiers(entry.mods) == chord
          and (entry.mouse_reporting or false) == reporting then return end
    end
    table.insert(mouse,{event={[phase]={button='Left',streak=1}},mods=mods,
      mouse_reporting=reporting,action=action})
  end
  local function bindClick(mods, reporting, mode)
    local up = act.OpenLinkAtMouseCursor
    if mode then
      up = wezterm.action_callback(function(w,p)
        wezterm.GLOBAL[gestureKey(p)] = {mode=mode, time=os.time()}
        w:perform_action(act.OpenLinkAtMouseCursor,p)
      end)
    end
    bindButton('Down',mods,reporting,act.Nop)
    bindButton('Up',mods,reporting,up)
  end
  bindClick(primary,false)
  bindClick(primary,true)
  bindClick(primary .. '|SHIFT',false,'default')
  bindClick(primary .. '|ALT',false,'ask')
  bindClick(primary .. '|ALT',true,'ask')
  bindClick(primary .. '|ALT|SHIFT',false,'ask')
  config.mouse_bindings = mouse
  local keys, mods = config.keys or {}, primary .. '|ALT'
  for _,entry in ipairs(keys) do
    if entry.key == 'o' and modifiers(entry.mods) == modifiers(mods) then return end
  end
  table.insert(keys,{key='o',mods=mods,action=act.EmitEvent 'opener-choose'})
  config.keys = keys
end

function M.apply_to_config(config, opts)
  opts = opts or {}
  local root = assert(opts.root, 'Set root to the wezterm-opener checkout')
  local function module(name)
    local path = root .. '/plugin/' .. name .. '.lua'
    wezterm.add_to_config_reload_watch_list(path)
    return dofile(path)
  end
  wezterm.add_to_config_reload_watch_list(root .. '/plugin/init.lua')
  local detector, resolver = module('detector'), module('resolver')
  local launcher, picker = module('launcher'), module('picker')
  local apps = launcher.defaults(root)
  for id,app in pairs(opts.openers or {}) do apps[id] = app end
  local rules = opts.rules or resolver.defaults
  local split = opts.split or {}
  local function open(w,p,request,mode)
    local ids, ask = resolver.resolve(request.file,rules,opts.mime_types)
    if mode=='system' and not ask then return wezterm.open_with(request.file) end
    local function launch(win,source,id,direction)
      local ok,err = pcall(launcher.launch,source,apps[id],request,split,direction)
      if not ok then notify(win,tostring(err)) end
    end
    if mode~='ask' and not ask and apps[ids[1]] then return launch(w,p,ids[1]) end

    picker.application(w,p,request,ids,apps,launch)
  end
  local function openFile(w,p,path,mode)
    local cwd = detector.cwd(p)
    if not cwd then return notify(w,'Select a local pane first.') end
    local request = detector.parse(cwd,path)
    if not request or not detector.exists(request.file) then
      return notify(w,'Local file not found or unsupported path.')
    end
    open(w,p,request,mode)
  end
  local function openUrl(w,p,url,mode)
    open(w,p,{file=url,cwd=detector.cwd(p) or wezterm.home_dir,label=url:match('^[^?#]+')},mode)
  end
  local function choose(w,p,text)
    text = text:match('^%s*(.-)%s*$')
    local url = detector.web_url(text)
    if url then return openUrl(w,p,url,'ask') end
    openFile(w,p,text,'ask')
  end
  local links = config.hyperlink_rules or wezterm.default_hyperlink_rules()
  for _,rule in ipairs(detector.rules()) do table.insert(links,rule) end
  config.hyperlink_rules = links
  wezterm.on('open-uri',function(w,p,uri)
    local key = gestureKey(p)
    local click = wezterm.GLOBAL[key]
    wezterm.GLOBAL[key] = nil
    local mods = w:keyboard_modifiers() or ''
    local mode = click and os.time()-click.time <= 1 and click.mode
    -- Shift may be consumed by WezTerm when it bypasses mouse reporting.
    if not mode and mods:find('ALT') then mode = 'ask' end
    if not mode and mods:find('SHIFT') then mode = 'default' end
    local path = detector.local_path(uri)
    if path then
      if path:match('[/\\]$') then return end
      if not mode and mods ~= '' and mods ~= 'NONE' then mode = 'system' end
      openFile(w,p,path,mode)
    else
      if not mode or p:get_domain_name() ~= 'local' then return end
      local url = detector.web_url(uri)
      if not url then return end
      openUrl(w,p,url,mode)
    end
    return false
  end)
  wezterm.on('opener-choose',function(w,p)
    if p:get_domain_name() ~= 'local' then return notify(w,'Select a local pane first.') end
    local selected = w:get_selection_text_for_pane(p)
    if selected and selected ~= '' then return choose(w,p,selected) end
    local cwd = detector.cwd(p)
    if not cwd then return notify(w,'Select a local pane first.') end
    picker.files(w,p,cwd,choose)
  end)
  if opts.bindings ~= false then
    bind(config,opts.primary or (wezterm.target_triple:find('apple') and 'CMD' or 'CTRL'))
  end
end

return M
