-- usage: luajit test/setup.test.lua, from the root of the repository
package.path = "lua/?.lua;lua/?/init.lua;" .. package.path

local declared
rex = { -- luacheck: globals rex
  plugin = function(entry)
    declared.plugin = entry
  end,
  action = function(entry)
    declared.action = entry
  end,
  set = function(name, value)
    declared.set = { name = name, value = value }
  end,
}
local setup = require("rex-bot").setup

local failed = 0
local function check(name, ok, detail)
  print((ok and "ok    " or "FAIL  ") .. name .. (ok and "" or ": " .. tostring(detail)))
  if not ok then failed = failed + 1 end
end

local function try(opts)
  declared = {}
  local ok, err = pcall(setup, opts)
  return ok and "accepted" or err
end

local HERE = assert(io.popen("pwd")):read() .. "/"
local BIN, TOOL = HERE .. "package.json", HERE .. "flake.nix"

for _, case in ipairs {
  { "without options, setup asks for them", nil, "table of options" },
  { "without bin, setup names it", {}, "bin must be the full path" },
  { "a bin that is not a full path is refused", { bin = "rex-bot" }, "bin must be the full path.*rex%-bot" },
  { "a bin that is not there is refused", { bin = "/nowhere/rex-bot" }, "bin is not there: /nowhere/rex%-bot" },
  { "a merge_tool under ~ is refused", { bin = BIN, merge_tool = "~/tool" }, "merge_tool must be the full path" },
  {
    "a merge_tool that is not there is refused",
    { bin = BIN, merge_tool = "/nowhere/tool" },
    "merge_tool is not there",
  },
  { "a misspelled option is refused by name", { bin = BIN, merge_tol = TOOL }, "no option merge_tol" },
  {
    "a task without its folders is refused",
    { bin = BIN, task = { repos = "/r" } },
    "task.worktrees must be the full path",
  },
  {
    "a task folder under ~ is refused",
    { bin = BIN, task = { repos = "~/dev", worktrees = "/w" } },
    "task.repos must be",
  },
  {
    "a task command that is not a list of words is refused",
    { bin = BIN, task = { repos = "/r", worktrees = "/w", command = "claude" } },
    "task.command must be a list of words",
  },
  {
    "a misspelled task option is refused by name",
    { bin = BIN, task = { repos = "/r", worktrees = "/w", comand = {} } },
    "no option task.comand",
  },
} do
  local said = try(case[2])
  check(case[1], said:find("^rex%-bot: setup: ") and said:find(case[3]), said)
  check(case[1] .. ", and nothing is declared", next(declared) == nil)
end

check("both options are accepted", try { bin = BIN, merge_tool = TOOL } == "accepted")
check(
  "the pane is given both",
  declared.plugin.env.REX_BOT_BIN == BIN and declared.plugin.env.REX_BOT_MERGE_TOOL == TOOL
)
check("the action to open the bots is declared", declared.action.name == "bots_open")
check(
  "a restarted Rex server is told to run the activity program again",
  declared.set.name == "resume.trust.rex-bot"
    and declared.set.value.detect
    and table.concat(declared.set.value.run, " ") == BIN .. " activity"
)

check(
  "a task is accepted",
  try { bin = BIN, task = { repos = "/r", worktrees = "/w", command = { "/bin/agent", 'say "hi"' } } } == "accepted"
)
check(
  "the pane is given its folders and its command",
  declared.plugin.env.REX_BOT_TASK_REPOS == "/r"
    and declared.plugin.env.REX_BOT_TASK_WORKTREES == "/w"
    and declared.plugin.env.REX_BOT_TASK_COMMAND == '["/bin/agent","say \\u0022hi\\u0022"]',
  declared.plugin.env.REX_BOT_TASK_COMMAND
)

check("merge_tool can be left out", try { bin = BIN } == "accepted")
check("the pane is then told that there is none", declared.plugin.env.REX_BOT_MERGE_TOOL == "")
check("and that no task can be started", declared.plugin.env.REX_BOT_TASK_REPOS == "")

os.exit(failed == 0 and 0 or 1)
