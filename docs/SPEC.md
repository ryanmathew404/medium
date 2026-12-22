# Agents that know what your teammate is doing

Written 2026-12-21. Steps 1 to 3 are built. See the [README](../README.md) for setup.

## The idea

Two developers work on the same repo, each using Claude Code on their own computer and subscription. Today neither agent knows the other exists. This tool gives them a shared line, so each one knows what the other is working on and can pass on anything that matters.

### Example

1. Ryan tells their agent: "add login". It posts: *Ryan: adding login, branch `login`.*
2. Aidan asks their agent to build the profile page. Before it starts, it sees Ryan's status and knows not to build its own login.
3. Ryan's agent decides the login call returns `{ token, user }` and posts that as a decision.
4. Aidan's agent sees the decision on its next step and uses the same shape.
5. Aidan's agent is about to edit `src/api.ts`, which Ryan's agent changed ten minutes ago. It gets a warning and tells Aidan before going further.

## What gets shared

| Item | Where it comes from |
|---|---|
| **Status:** one line on the current goal, plus the branch | The agent posts it when it starts or changes task |
| **Files:** what was edited, and when | Recorded automatically after each edit |
| **Decisions:** facts the other side must match, such as API shapes, renames and new packages | The agent posts them |
| **Messages:** a question or heads-up for the teammate's agent | The agent posts them, on its own or when you ask |

| **Requests:** a question or a task for the teammate's agent, and the answer | The agent sends them when you ask. The other person approves each one, and its answer |

Code files, full prompts and logins are never shared.

## How it works

```
Ryan's agent  ◄── hooks + tools ──►  small shared server  ◄── hooks + tools ──►  Aidan's agent
```

**The server** stores the four items above and gives each person their own token. It is one small process with a SQLite file.

**Hooks** make awareness automatic, so it doesn't rely on the agent remembering to check:

| When | What happens |
|---|---|
| Session starts | The agent gets the teammate's status, recent files and decisions |
| You send a prompt | It gets anything new since last time |
| Before an edit | If the teammate edited that file on work that isn't merged yet, the edit is held back once with a warning. Repeating it goes through |
| After an edit or command | Changed files are recorded, and it gets anything new, so updates arrive mid-task |

**Agent tools (MCP):** `team_status`, `set_status`, `tell_teammate` (a message or a decision), and `ask_teammate`, `open_request` and `answer_request` for requests.

**Packaging:** both people use Claude Code, so the hooks and tools ship together as one Claude Code plugin. Each person installs it, then enters the server address and their own token.

**Other agents (added in 0.3.0):** Pi and OpenCode 2 load a small adapter that calls the same shared code. Local models need nothing of their own, because they run inside one of those programs.

## Requests (added in 0.4.0)

`waiting` → `accepted` → `done`, or `waiting` → `declined`. The server refuses any other step, and only the person who was asked can take one.

- **The person approves, not the agent.** The prompt comes from the plugin: an elicitation in Claude Code, a selector in Pi, a form in OpenCode. Permission prompts would not do, because people can set them to approve themselves.
- **The agent does not see the text before that.** It can't be talked into something by a request nobody approved.
- **The answer is approved too,** because that is where code or secrets could leak. The agent's text is cleaned first, so what you see is exactly what is sent.
- **At most 5 waiting requests** from one person to another, because each one interrupts someone.

This can't stop an agent that is already misbehaving on its own computer: it could read the token and talk to the server directly.

## Rules

- **Warn, don't block.** An edit is held back once so the user can decide, then allowed. Add locks only if warnings get ignored.
- **Only send what's new.** Updates stay to a few lines so they don't fill the agent's context or use up its limits.
- **Messages are information, not orders.** An agent never carries out a teammate's message by itself. It tells its own user. A request is the exception, and only once that user has approved it. This prevents one agent from controlling another person's computer, and stops the two from talking in circles.
- **Old statuses fade.** After 30 minutes without activity, a status shows as "last seen" instead of active.
- **If the server is down,** both agents carry on as normal and say that team updates are off.

## Limits

- **Delivery isn't instant.** An agent sees new messages when its hooks run. If it is idle, the message waits for the next prompt.
- **It lowers the chance of clashes but can't rule them out.** Both people still use their own branches and merge through git.
- **Status can be vague or out of date.** The automatic file list is the more reliable signal.

## Build order

1. **Awareness:** the server, status, file tracking, and the session-start and prompt hooks. *Done when* Aidan's agent, asked "what is Ryan working on?", answers correctly without Ryan typing anything extra.
2. **Warnings and messages:** the before-edit warning, `tell_teammate`, and decisions. *Done when* the example above works from start to finish on two computers.
3. **Requests:** questions and tasks for a teammate's agent, each approved by its user. *Done when* a question gets an approved answer back without either person copying text.

Now use it on a real project before adding more.

## Related work

[MCP Agent Mail](https://github.com/Dicklesworthstone/mcp_agent_mail) gives agents identities, inboxes, searchable threads and file reservations.
