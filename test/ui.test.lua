-- usage: luajit test/ui.test.lua, from the root of the repository
package.path = "lua/?.lua;" .. package.path
local ui = require("rex-bot.ui")

local NARROW = "•│─▎▄▀●✓▲✕→↗"
local function width(s)
  local n = 0
  for c in s:gmatch("[%z\1-\127\194-\244][\128-\191]*") do
    n = n + ((#c < 3 or NARROW:find(c, 1, true)) and 1 or 2)
  end
  return n
end

local function plain(line)
  local out = ""
  for _, p in ipairs(line) do
    out = out .. p.text
  end
  return out
end

local failed = 0
local function check(name, ok, detail)
  print((ok and "ok    " or "FAIL  ") .. name .. (ok and "" or ": " .. tostring(detail)))
  if not ok then failed = failed + 1 end
end

local function node(type, props, children)
  return { type = type, props = props or {}, children = children or {} }
end

local URL = "https://example.com/1"
local card = node("Card", {
  title = "設定の項目名が古く、テストが止まっている",
  tone = "danger",
  badge = "ログで確認",
}, {
  node("Text", { text = "`build` が**失敗**しました。\n2行目" }),
  node("Code", { text = "unknown option: old-name\n" }),
  node("Links", {
    items = {
      { label = "app #12", url = URL },
      { label = "app #13", url = URL, note = "同じcheckが失敗" },
    },
  }),
  node("KeyValue", {
    items = {
      { label = "経過", value = "3日" },
      { label = "とても長い項目名がここに入る", value = "値" },
    },
  }),
  node("List", { items = { "一つ目の項目", "二つ目" } }),
  node("Table", { columns = { "PR", "状態" }, rows = { { "#12", "失敗" }, { "#13" } } }),
  node("Callout", { title = "次の一手", text = "設定を開いてください。" }),
  node("Card", { title = "入れ子" }),
})
local stats = node(
  "Stats",
  { items = { { label = "新規", value = "3", tone = "danger" }, { label = "継続中", value = "0" } } }
)
local parts = {
  { kind = "text", text = "# 見出し\n本文" },
  { kind = "ui", root = node("Stack", {}, { stats, card }) },
}

local too_wide
for limit = 24, 140 do
  for _, line in ipairs(ui.parts(parts, limit, width)) do
    if width(plain(line)) > limit then too_wide = limit .. " " .. plain(line) end
  end
end
check("nothing is wider than the pane", not too_wide, too_wide)

local uneven
for _, limit in ipairs { 30, 60, 100 } do
  for _, line in ipairs(ui.parts({ { kind = "ui", root = card } }, limit, width)) do
    if width(plain(line)) ~= limit then uneven = limit .. " " .. plain(line) end
  end
end
check("a card reaches both edges on every line", not uneven, uneven)

local linked, bare
for _, line in ipairs(ui.parts(parts, 60, width)) do
  for _, p in ipairs(line) do
    if p.link == URL and p.text:find("#12", 1, true) then linked = true end
    if p.bg and p.text:find("%S") and not p.fg then bare = p.text end
  end
end
check("a link keeps its address", linked)
check("text on a surface has a colour of its own", not bare, bare)

local request = {
  title = "app #7 をmergeしますか？",
  state = "pending",
  fields = { { label = "更新内容", value = ("長い"):rep(40) .. "終わり" } },
  options = { "A", "B" },
  target = { repo = "o/app", number = 7, revision = "0123456789" },
}
local all = ""
for _, line in ipairs(ui.request(request, "承認待ち", 40, width)) do
  all = all .. plain(line)
end
for _, needle in ipairs { "承認待ち", "終わり", "o/app#7 (0123456)", "2. B" } do
  check("a request shows " .. needle, all:gsub("[ ▎]", ""):find((needle:gsub(" ", "")), 1, true), all)
end

local mine = ui.message({ author = "owner", text = "なぜ？" }, "12:00", 40, width)
check(
  "the owner's message stands on the right",
  plain(mine[2]):match("^%s%s%s%s%s%s%s%s") and width(plain(mine[2])) == 40,
  plain(mine[2])
)

local broken
request.title, request.fields[1].value = "一行目\n二行目", "a\nb"
for _, lines in ipairs {
  ui.request(request, "承認待ち", 40, width),
  ui.message({ author = "system", text = "Status: done\nResult: ok" }, "", 40, width),
} do
  for _, line in ipairs(lines) do
    if plain(line):find("\n", 1, true) then broken = plain(line) end
  end
end
check("a line end in the text starts a new line", not broken, broken)

local function drawn(props)
  local out = {}
  for _, line in ipairs(ui.parts({ { kind = "ui", root = node("Task", props) } }, 60, width)) do
    out[#out + 1] = plain(line)
  end
  return table.concat(out, "\n")
end
local task = { repo = "example/app", branch = "fix/thing", number = "2" }
task.text = "Reply with **this** `text`.\nSecond line"
local shown = drawn(task)
check(
  "a task shows its number, where it is done and its text as written",
  shown:find("着手 2", 1, true)
    and shown:find("example/app  fix/thing", 1, true)
    and shown:find("Reply with **this** `text`.", 1, true)
    and shown:find("Second line", 1, true),
  shown
)
task.number = nil
check("a task of an earlier report has no number", not drawn(task):find("着手 %d"), drawn(task))

os.exit(failed == 0 and 0 or 1)
