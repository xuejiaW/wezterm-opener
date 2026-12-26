local M = {}
local types = {
  md='text/markdown', markdown='text/markdown', html='text/html', htm='text/html',
  pdf='application/pdf', png='image/png', jpg='image/jpeg', jpeg='image/jpeg',
  svg='image/svg+xml', gif='image/gif', webp='image/webp', bmp='image/bmp',
  avif='image/avif', ico='image/x-icon', json='application/json', xml='application/xml',
}
for ext in ('txt lua py c h cc cpp hpp cs rs go rb js mjs ts jsx tsx css sh ps1 toml ini yaml yml csv log sql java kt swift'):gmatch('%S+') do
  types[ext] = 'text/plain'
end

-- Glob subset: * and ? match within a segment, ** also crosses slashes.
local function glob(value, pattern)
  local parts, i = {'^'}, 1
  pattern = pattern:lower()
  while i <= #pattern do
    local c = pattern:sub(i, i)
    if pattern:sub(i, i+1) == '**' then
      table.insert(parts, '.*')
      i = i + 1
    elseif c == '*' then table.insert(parts, '[^/]*')
    elseif c == '?' then table.insert(parts, '[^/]')
    else table.insert(parts, (c:gsub('([%^%$%(%)%%%.%[%]%+%-])', '%%%1'))) end
    i = i + 1
  end
  return value:lower():match(table.concat(parts) .. '$') ~= nil
end

function M.resolve(file, rules, mime_types)
  local web = file:lower():match('^https?://')
  local name = file:match('[^/]+$') or file
  local ext = name:lower():match('%.([^.]+)$')
  local mime = (mime_types or {})[ext] or types[ext] or 'application/octet-stream'
  for _, rule in ipairs(rules) do
    local url = rule.url
    local subject = url and url:find('/', 1, true) and file or name
    if (not web or (url and url:lower():match('^https?://'))) and
        (not url or glob(subject, url)) and (not rule.mime or glob(mime, rule.mime)) then
      local use = rule.use
      return type(use) == 'string' and {use} or use, rule.ask
    end
  end
  if web then return {'viewer','browser'} end
  return {}, true
end

M.defaults = {
  {url='https://**', use={'viewer','browser'}},
  {url='http://**', use={'viewer','browser'}},
  {url='*.md', use={'nvim','viewer','vscode','system'}},
  {url='*.markdown', use={'nvim','viewer','vscode','system'}},
  {mime='text/html', use={'viewer','nvim','vscode','system'}},
  {mime='image/*', use={'viewer','system'}},
  {mime='application/pdf', use={'viewer','system'}},
  {mime='text/*', use={'nvim','vscode','system'}},
  {mime='application/json', use={'nvim','vscode','system'}},
  {url='*', use={'system','nvim','vscode'}, ask=true},
}
return M
