-- rex-bot: Hermes bots in a pane of Rex, with the cards that wait for approval.
--
-- setup declares the plugin that draws the pane, block.lua, and the action bots_open, which the
-- configuration binds to a key.
local M = {}

local INBOX = "dev.rex-bot.inbox"
local ACTIVITY_LABEL = "Bots activity"
local OPTIONS = { bin = true, merge_tool = true, task = true }

local function fail(why)
  error("rex-bot: setup: " .. why, 0)
end

local function check_file(name, path)
  if type(path) ~= "string" or path:sub(1, 1) ~= "/" then
    fail(name .. " must be the full path of a file, and is " .. tostring(path))
  end
  local file = io.open(path)
  if not file then fail(name .. " is not there: " .. path) end
  file:close()
end

local function check_task(task)
  if type(task) ~= "table" then fail("task must be a table with repos and worktrees") end
  for _, name in ipairs { "repos", "worktrees" } do
    local path = task[name]
    if type(path) ~= "string" or path:sub(1, 1) ~= "/" then
      fail("task." .. name .. " must be the full path of a folder, and is " .. tostring(path))
    end
  end
  for name in pairs(task) do
    if name ~= "repos" and name ~= "worktrees" and name ~= "command" then
      fail("there is no option task." .. tostring(name) .. ", only repos, worktrees and command")
    end
  end
  if task.command == nil then return end
  if type(task.command) ~= "table" or #task.command == 0 then fail("task.command must be a list of words") end
  for _, word in ipairs(task.command) do
    if type(word) ~= "string" then fail("task.command must be a list of words") end
  end
end

-- The words of a command as a JSON array, for the environment of the pane
local function words(command)
  local out = {}
  for i, word in ipairs(command or {}) do
    out[i] = '"' .. word:gsub('[%c"\\]', function(c)
      return ("\\u%04x"):format(c:byte())
    end) .. '"'
  end
  return "[" .. table.concat(out, ",") .. "]"
end

local function check(opts)
  if type(opts) ~= "table" then fail("give it a table of options") end
  for name in pairs(opts) do
    if not OPTIONS[name] then fail("there is no option " .. tostring(name) .. ", only bin, merge_tool and task") end
  end
  check_file("bin", opts.bin)
  if opts.merge_tool ~= nil then check_file("merge_tool", opts.merge_tool) end
  if opts.task ~= nil then check_task(opts.task) end
  if not rex.plugin then fail("needs Rex 1.1 or later") end
end

local function blocks_of(session_id)
  local found = {}
  local view = rex.session.view { session_id = session_id }
  for _, window in ipairs(view and view.windows or {}) do
    for _, layer in ipairs(window.layers) do
      for _, block in ipairs(layer.blocks) do
        found[#found + 1] =
          { window_id = window.window_id, id = block.block_id, flavor = block.flavor, label = block.label }
      end
    end
  end
  return found
end

local function find_bots()
  local listed, err = rex.session.list {}
  if not listed then error("can't list the sessions: " .. tostring(err), 0) end
  for _, session in ipairs(listed.sessions or {}) do
    for _, block in ipairs(blocks_of(session.session_id)) do
      if block.flavor == INBOX then return session.session_id, block.window_id, block.id end
    end
  end
end

local function make_bots()
  local made, err = rex.session.create {
    label = "Bots",
    initial_windows = { { window_label = "Bots", layout = rex.layout.block { flavor = INBOX } } },
  }
  if not made then error("can't open the bots: " .. tostring(err), 0) end
  local window = made.initial_windows[1]
  return made.session_id, window.window_id, window.block_ids[1]
end

-- Rex's activity view reads the OSC 7501 reports of programs in terminals, so a small terminal
-- under the pane reports the bots.
local function add_activity(session_id, anchor_id, bin, env)
  for _, block in ipairs(blocks_of(session_id)) do
    if block.label == ACTIVITY_LABEL then return end
  end
  local _, err = rex.session.new_split {
    session_id = session_id,
    anchor_id = anchor_id,
    direction = "vertical",
    side = "after",
    ratio = 0.95,
    layout = rex.layout.block {
      flavor = "com.superlogical.terminal.shell",
      label = ACTIVITY_LABEL,
      -- Rex keeps no status from a program it starts through the login wrapper
      options = { shell = "none", login = false, command = { bin, "activity" }, env = env },
    },
  }
  if err then rex.log("can't add the activity terminal: " .. tostring(err)) end
end

local function put_first(session_id)
  local listed = rex.session.list {}
  local first = listed and listed.sessions[1]
  if not first or first.session_id == session_id then return end
  local _, err = rex.session.move { session_id = session_id, before_session_id = first.session_id }
  if err then rex.log("can't move the bots to the top: " .. tostring(err)) end
end

-- opts.bin         the rex-bot command, as a full path
-- opts.merge_tool  the command that merges what you approve, as a full path. Without it, cards can
--                  be read and rejected but not approved
function M.setup(opts)
  check(opts)
  -- An empty value means no merge tool, and overrides REX_BOT_MERGE_TOOL in the server's environment
  local task = opts.task or {}
  local env = {
    REX_BOT_BIN = opts.bin,
    REX_BOT_MERGE_TOOL = opts.merge_tool or "",
    -- Empty folders mean that no task can be started from the pane
    REX_BOT_TASK_REPOS = task.repos or "",
    REX_BOT_TASK_WORKTREES = task.worktrees or "",
    REX_BOT_TASK_COMMAND = words(task.command),
  }

  rex.plugin { name = "rex-bot", module = "rex-bot.block", env = env }

  -- A restart of the Rex server starts a shell in the activity terminal unless a rule names the program
  rex.set("resume.trust.rex-bot", {
    command = { "rex-bot activity" },
    run = { opts.bin, "activity" },
    detect = true,
  })

  rex.action {
    name = "bots_open",
    title = "Bots: Open",
    run = function()
      local session_id, window_id, block_id = find_bots()
      if not session_id then
        session_id, window_id, block_id = make_bots()
      end
      add_activity(session_id, block_id, opts.bin, env)
      put_first(session_id)
      rex.client.queue("session.select", { session_id = session_id, window_id = window_id })
    end,
  }
end

return M
