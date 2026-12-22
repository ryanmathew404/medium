<p align="center"><img src="assets/logo.png" width="320" alt="Medium logo: an old photograph of a seated woman holding a beam of light between her hands, overlaid with typed characters"></p>

# Medium

[![Tests](https://github.com/ryanmathew404/medium/actions/workflows/test.yml/badge.svg)](https://github.com/ryanmathew404/medium/actions/workflows/test.yml)

Two people, two Claude Codes, one repo. Medium lets each Claude know what the other one is doing, so they don't build the same thing twice or edit the same file without anyone noticing.

The name comes from the other kind of medium: someone who passes messages between people who can't see each other.

Everyone keeps their own computer, branch and Claude account. A small server that you run passes the updates along.

> **Early version.** It has been tested with real Claude Code sessions on one computer. It hasn't had much use by separate teams yet, so please [report problems](https://github.com/ryanmathew404/medium/issues).

## What it looks like

1. Sam asks their Claude to add login. It shares *"Adding login"* with the team.
2. Sam's Claude decides that login returns `{ token, user }` and shares that as a decision.
3. Alex asks their Claude for a profile page. It already knows about Sam's work and uses the same format.
4. Alex's Claude goes to edit `src/api.js`, which Sam has changed but not merged. The edit is held back once, and Claude asks Alex what to do:

```
Medium: this edit was held back once because a teammate has changes to src/api.js that are not merged yet:
- sam changed it 4 min ago on branch login
```

## What it does

- **Status:** Claude shares one line about its current task. Ask "what is Sam working on?" at any time.
- **File tracking:** teammates see the names of files you've changed but not merged.
- **Same-file warning:** the first edit to a file your teammate has changed is held back once. If you say go ahead, it goes through.
- **Messages:** say "tell Alex the login API is ready". Alex's Claude passes it on, and is told not to act on it.
- **Decisions:** things both sides must match, such as an API shape, are shown at the start of every session. Claude uses them as facts about the code and tells you when it relies on one.

Updates reach Claude when a session starts, when you send a prompt, and while it works, after it edits a file or runs a command. An idle Claude catches up on your next prompt.

## Setup

Everyone needs [Claude Code](https://code.claude.com/docs/en/setup), [Node.js 24](https://nodejs.org/) or newer, and git.

### 1. Start the server (one person)

```
git clone https://github.com/ryanmathew404/medium
cd medium
node server/server.mjs add sam
node server/server.mjs add alex
```

Each `add` prints that person's token once. Send it to them privately, because anyone with a token can read and post updates for every repo on that server. Run a separate server for each team (set a different `PORT` and `MEDIUM_DB`).

Now choose how your teammates will reach the server.

**Trying it on one computer:** run `node server/server.mjs`. The address is `http://localhost:4747`.

**Two or more computers:** the simplest way is [Tailscale](https://tailscale.com/), a private network between your computers. Install it on each one, make sure they can reach each other, then find the server computer's address with `tailscale ip -4`. Start the server on that address:

```powershell
# Windows PowerShell
$env:HOST = "100.x.y.z"; node server/server.mjs
```

```sh
# macOS or Linux
HOST=100.x.y.z node server/server.mjs
```

The address is then `http://100.x.y.z:4747`. Updates only flow while that computer is on and the server is running.

You can also host it anywhere that gives you HTTPS and a disk that is kept between restarts. The plugin only sends your token over HTTPS, Tailscale or localhost.

### 2. Turn it on for your repo (one person)

Add an empty file called `.medium` to the root of the repo you're building together, then commit and push it. Medium ignores every repo without that file. The repo also needs a git remote called `origin`.

### 3. Install the plugin (everyone)

In Claude Code:

```
/plugin marketplace add ryanmathew404/medium
/plugin install medium@medium
```

Enter the server address and your own token when asked, then restart Claude Code. If it doesn't ask, or you need to change them later, run `/plugin configure medium@medium`.

The first time Claude shares a status or sends a message, you can choose to always allow it. Leave messages on ask if you want to check each one first.

### 4. Check that it works

Open Claude Code in the shared repo and ask "what is my team working on?" If the server can't be reached, you'll see a "team updates are off" notice and Claude carries on as normal.

## What gets shared

| Shared with your team | Never sent |
|---|---|
| Your name, repo name and branch | What's inside your files |
| Your status line, messages and decisions, as written by your Claude | Your full prompts and Claude's replies |
| Names of changed files that aren't merged, except those ignored by git | Your Claude login |

All of it goes only to the server you run. Teammates' text is always marked as information rather than instructions, and Claude is told never to act on requests in it. That lowers the risk but can't remove it, so only give tokens to people you trust.

## Limits

- Files changed by shell commands are tracked, but they aren't held back first.
- It doesn't lock or merge anything. You still use branches and pull requests.
- A file saved without real changes can show as changed until the next `git status`.
- A squash-merged branch shows as unmerged until you delete it locally, or for up to 7 days.
- If you use two computers, add each one under its own name, such as `sam-laptop`.
- It works with Claude Code only.

## Managing the server

| To do this | Run |
|---|---|
| Add someone | `node server/server.mjs add <name>` |
| Remove someone, cancel their token and delete what they shared, including decisions | `node server/server.mjs remove <name>` |

Settings are environment variables: `HOST` (default `127.0.0.1`), `PORT` (default `4747`) and `MEDIUM_DB` (default `medium.db` in the current folder).

## Development

There are no dependencies to install.

```
node --test
```

- [`server/server.mjs`](server/server.mjs): the shared server, using Node's built-in SQLite
- [`plugin/`](plugin): the Claude Code plugin, with its hooks and tools in [`medium.mjs`](plugin/medium.mjs)
- [`docs/SPEC.md`](docs/SPEC.md): the design and the reasons behind it

To try local changes, run `claude --plugin-dir ./plugin`.

## License

[MIT](LICENSE)

This project has no connection to Medium.com.
