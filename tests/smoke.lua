-- Run with wezterm --config-file /absolute/path/to/tests/smoke.lua show-keys
local wezterm = require 'wezterm'
local root = wezterm.config_dir:gsub('\\','/'):gsub('/tests$', '')
local config = wezterm.config_builder()

local function test()
  local detector = dofile(root .. '/plugin/detector.lua')
  local resolver = dofile(root .. '/plugin/resolver.lua')
  local launcher = dofile(root .. '/plugin/launcher.lua')
  local windows = wezterm.target_triple:find('windows') ~= nil
  local primary = wezterm.target_triple:find('apple') and 'SUPER' or 'CTRL'
  local demo = root .. '/viewer/demo/海岸 预览.html'
  local uri = 'file://' .. (windows and '/' or '') .. demo:gsub(' ', '%%20')
  assert(detector.parse(root, uri).file == demo)
  assert(detector.exists(demo), 'Chinese path missing')
  local req = detector.parse(root, './src/file.cpp:13:17')
  assert(req.file == root .. '/src/file.cpp' and req.line == '13' and req.column == '17')
  assert(detector.parse(root, '"docs/my doc.md"').file == root .. '/docs/my doc.md')
  assert(not detector.parse(root, 'file://badhost/etc/file.txt'))
  assert(not detector.parse(root, 'file:///bad%00name'))
  assert(not detector.parse(root, 'https://example.com/a.md'))
  assert(not detector.parse(root, '//example.com/a.md'))
  assert(not detector.parse(root, 'foo.txt:bar.txt'))
  assert(not detector.local_path('https://example.com/foo.md'))
  if windows then
    assert(detector.parse(root, [[C:\test\foo.md]]).file == 'C:/test/foo.md')
    assert(not detector.parse(root,'C:/NUL.txt'))
  else
    assert(detector.parse(root,'Con.md').file == root .. '/Con.md')
    assert(detector.parse(root,'~/notes.md').file == wezterm.home_dir .. '/notes.md')
  end
  for name,id in pairs({['a.MD']='nvim',['demo.HTML']='viewer',['m.Js']='nvim',
      ['photo.Png']='viewer',['test.pdf']='viewer',['a.json']='nvim'}) do
    assert(resolver.resolve(root .. '/' .. name,resolver.defaults)[1] == id, name)
  end
  local ids,ask = resolver.resolve('setup.exe',resolver.defaults)
  assert(ask and ids[1]=='system')
  assert(resolver.resolve('a+x.md',{{url='a+?.md',use='custom'}})[1]=='custom')
  assert(resolver.resolve('/docs/note.q',{{url='**/docs/*',mime='text/*',use='x'}},{q='text/plain'})[1]=='x')
  local web = 'https://example.org/file.md'
  assert(resolver.resolve(web,resolver.defaults)[1]=='viewer')
  assert(resolver.resolve(web,{{url='https://example.org/**',use='browser'}})[1]=='browser')
  local pane = {calls={}}
  function pane:split(options) table.insert(self.calls,options) end
  local app = {pane={'nvim','+{line}','--','{file}'}}
  launcher.launch(pane,app,req,{direction='Right'})
  launcher.launch(pane,app,detector.parse(root,'x %1 & yy.md'),{direction='Right'},'Bottom')
  assert(#pane.calls==2 and pane.calls[1].args[2]=='+13' and pane.calls[1].direction=='Right')
  assert(pane.calls[2].direction=='Bottom' and pane.calls[2].args[3]==root .. '/x %1 & yy.md')
  local apps = launcher.defaults(root)
  wezterm.log_info('Openers: ' .. table.concat((function()
    local names={}
    for name in pairs(apps) do table.insert(names,name) end
    return names
  end)(), ', '))
  dofile(root .. '/plugin/init.lua').apply_to_config(config,{root=root,openers={nvim=app,viewer={pane={'viewer','{file}'}}}})
  -- Check WezTerm accepts the selector and direction options without spawning a GUI.
  local picker = dofile(root .. '/plugin/picker.lua')
  local w = {perform_action=function(_,action) assert(action) end}
  picker.application(w,pane,req,{'nvim'},{nvim=app},function() end)
  picker.files(w,pane,root,function() end)
  function pane:get_domain_name() return 'local' end
  function pane:pane_id() return 111 end
  local mods = 'NONE'
  function w:keyboard_modifiers() return mods end
  function pane:get_current_working_dir() return {scheme='file',file_path=root} end
  function w:toast_notification(_,text) error(text) end
  local used = 0
  function w:perform_action(action) assert(action); used = used+1 end
  function w:get_selection_text_for_pane() return 'plugin/init.lua' end
  wezterm.emit('open-uri',w,pane,'wez-open:plugin/init.lua:12')
  assert(#pane.calls == 3 and pane.calls[3].args[2]=='+12','click did not split')
  wezterm.emit('opener-choose',w,pane)
  assert(used==1 and #pane.calls==3,'interactive action must ask first')
  wezterm.emit('open-uri',w,pane,'https://example.org/foo.md')
  assert(used==1 and #pane.calls==3)
  mods='SHIFT|' .. primary
  for _,url in ipairs({'https://github.com/x/y/commit/abc','http://localhost:58201/',
      'http://127.0.0.1:4200?x=1#part','http://[::1]:8080/page.md'}) do
    wezterm.emit('open-uri',w,pane,url)
    assert(pane.calls[#pane.calls].args[1]=='viewer' and pane.calls[#pane.calls].args[2]==url)
  end
  mods='ALT|' .. primary
  wezterm.emit('open-uri',w,pane,'https://example.org/')
  wezterm.emit('open-uri',w,pane,'wez-open:plugin/init.lua')
  assert(used==3 and #pane.calls==7)
  mods=primary
  wezterm.emit('open-uri',w,pane,'wez-open:.gitignore')
  assert(used==4 and #pane.calls==7,'unknown file types must ask even on a system click')
  function w:get_selection_text_for_pane() return '  http://localhost:50888/?session=hidden  ' end
  wezterm.emit('opener-choose',w,pane)
  assert(used==5 and #pane.calls==7,'selected URLs must ask once')
  assert(not detector.web_url('https://user:pass@localhost:80/'))
  -- Exercise the actual bound callbacks even if the modifiers have been
  -- released by the time WezTerm asynchronously emits open-uri.
  mods='NONE'
  local pickers, reporting = 0, false
  function w:perform_action(action,source)
    if action=='OpenLinkAtMouseCursor' then
      wezterm.emit('open-uri',self,source,'http://localhost:50888/?session=hidden')
    else
      assert(action.InputSelector.title=='Open with · http://localhost:50888/')
      pickers=pickers+1
    end
  end
  for _,binding in ipairs(config.mouse_bindings) do
    if binding.event.Up and type(binding.action)=='table' and binding.action.EmitEvent then
      wezterm.emit(binding.action.EmitEvent,w,pane)
      if binding.mouse_reporting and binding.mods:find('ALT') then reporting=true end
    end
  end
  assert(reporting and pickers==3 and #pane.calls==8,'modified clicks must route exactly once')

  -- Existing assignments win even when the user spells Cmd as Super or reverses the order.
  local custom = {
    keys={{key='o',mods='ALT|'..primary,action=wezterm.action.Nop}},
    mouse_bindings={{event={Up={button='Left',streak=1}},mods='OPT|'..primary,action=wezterm.action.Nop}}
  }
  dofile(root .. '/plugin/init.lua').apply_to_config(custom,{root=root})
  assert(#custom.keys==1,'replaced a custom shortcut')
  assert(#custom.mouse_bindings==#config.mouse_bindings,'duplicated an equivalent mouse binding')
end

local ok,err = pcall(test)
if not ok then wezterm.log_error('TEST FAILURE: ' .. tostring(err))
else wezterm.log_info('Opener tests passed') end
return config
