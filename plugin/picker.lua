local wezterm = require 'wezterm'
local act = wezterm.action
local M = {}

function M.files(window, pane, cwd, select_path)
  local choices = {{id=':path', label='Enter path or URL…'}}
  local parent = cwd:gsub('[/\\]+$',''):match('^(.*[/\\])[^/\\]+$')
  if parent then table.insert(choices,{id=parent, label='..'}) end
  local ok, files = pcall(wezterm.read_dir, cwd)
  if ok then
    table.sort(files)
    for _, file in ipairs(files) do
      local name = file:match('[^/\\]+$')
      if name and not name:find('%c') then
        table.insert(choices, {id=file, label=name})
      end
    end
  end
  window:perform_action(act.InputSelector {
    title='Open with · ' .. cwd, choices=choices, fuzzy=true,
    action=wezterm.action_callback(function(w,p,id)
      if id == ':path' then
        w:perform_action(act.PromptInputLine {
          description='Local file path or HTTP(S) URL',
          action=wezterm.action_callback(function(win, source, value)
            if value and value ~= '' then select_path(win,source,value) end
          end),
        },p)
      elseif id then
        local is_dir = pcall(wezterm.read_dir,id)
        if is_dir then M.files(w,p,id,select_path) else select_path(w,p,id) end
      end
    end),
  },pane)
end

function M.application(window, pane, request, ids, apps, launch)
  local choices = {}
  for _,id in ipairs(ids) do
    local app = apps[id]
    if app then
      table.insert(choices,{id=id,label=(app.label or id) .. (app.pane and '  ·  pane' or '  ·  external')})
    end
  end
  if #choices == 0 then
    return window:toast_notification('WezTerm Opener','No available opener for this file.',nil,4500)
  end
  window:perform_action(act.InputSelector {
    title='Open with · ' .. (request.label or request.file), choices=choices,
    action=wezterm.action_callback(function(w,p,id)
      if not id then return end
      if not apps[id].pane then return launch(w,p,id) end
      w:perform_action(act.InputSelector {
        title='Split · ' .. (apps[id].label or id),
        alphabet='vshk123456789',
        choices={{id='Right',label='Right'}, {id='Bottom',label='Below'},
                 {id='Left',label='Left'}, {id='Top',label='Above'}},
        action=wezterm.action_callback(function(win,source,direction)
          if direction then launch(win,source,id,direction) end
        end),
      },p)
    end),
  },pane)
end
return M
