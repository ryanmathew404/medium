<p align="center"><img src="assets/logo.svg" width="280" alt="Medium logo: an ink drawing of a sleepy figure under a big pointed hat, holding up a giant mouse pointer"></p>

# Medium

[![Tests](https://github.com/ryanmathew404/medium/actions/workflows/test.yml/badge.svg)](https://github.com/ryanmathew404/medium/actions/workflows/test.yml)

Two people, two coding agents, one repo. Medium lets each agent know what the other one is doing, so they don't build the same thing twice or edit the same file without anyone noticing. The agents can also ask each other questions and hand over tasks, once the other person approves.

The name comes from the other kind of medium: someone who passes messages between people who can't see each other.

It works with [Claude Code](https://code.claude.com/docs/en/setup), [Pi](https://pi.dev/) and [OpenCode 2](https://opencode.ai/), including local models you run through Pi or OpenCode. Teammates don't have to use the same one.

Everyone keeps their own computer, branch and AI account. A small server that you run passes the updates along.

> **Early version.** It has been tested with real Claude Code sessions on one computer. Pi and OpenCode support is newer: it has been tested in both programs with a scripted model, but not yet with real or local models. Questions and tasks are the newest part: they have been tried in Pi and OpenCode the same way, but the approval prompt hasn't been tried in a real Claude Code session yet. Medium hasn't had much use by separate teams yet, so please [report problems](https://github.com/ryanmathew404/medium/issues).

## What it looks like

This example uses Claude, but any of the three works the same way.

1. Ryan asks their Claude to add login. It shares *"Adding login"* with the team.
2. Ryan's Claude decides that login returns `{ token, user }` and shares that as a decision.
3. Aidan asks their Claude for a profile page. It already knows about Ryan's work and uses the same format.
4. Aidan's Claude goes to edit `src/api.js`, which Ryan has changed but not merged. The edit is held back once, and Claude asks Aidan what to do:

```
Medium: this edit was held back once because a teammate has changes to src/api.js that are not merged yet:
- ryan changed it 4 min ago on branch login
```

## What it does

- **Status:** your agent shares one line about its current task. Ask "what is Ryan working on?" at any time.
- **File tracking:** teammates see the names of files you've changed but not merged.
- **Same-file warning:** the first edit to a file your teammate has changed is held back once. If you say go ahead, it goes through.
- **Messages:** say "tell Aidan the login API is ready". Aidan's agent passes it on, and is told not to act on it.
- **Questions:** say "ask Ryan's agent what login returns on an error". Ryan approves the question, Ryan's agent looks it up, and Ryan approves the answer before it comes back to you.
- **Handing over a task:** say "ask Aidan's agent to add an email field to the user API". Nothing starts until Aidan approves it.
- **Decisions:** things both sides must match, such as an API shape, are shown at the start of every session. Your agent uses them as facts about the code and tells you when it relies on one.

Updates reach your agent when a session starts, when you send a prompt, and while it works, after it edits a file or runs a command. An idle agent catches up on your next prompt.

### How approval works

When a teammate sends a question or task, your agent is told that it exists but not what it says. It then opens a prompt that shows *you* the text. The plugin shows this prompt itself, so your agent can't answer it, reword it or skip it, even if you let it run without asking for permissions. The reply works the same way: you see the exact text before it is sent.

- Say no, and your teammate is told you declined. Close the prompt or choose to decide later, and the request stays open.
- Approving a task lets your agent start on it in your copy of the repo. Its usual permission settings still apply.
- For a question, your agent is told not to change anything. That is an instruction to the agent and not a lock.
- If nobody is there to answer, for example in `claude -p`, `pi -p` or `opencode run`, the request stays closed.

## Setup

Everyone needs git and one of the three coding agents. Claude Code users and whoever runs the server also need [Node.js 24](https://nodejs.org/) or newer.

### 1. Start the server (one person)

```
git clone https://github.com/ryanmathew404/medium
cd medium
node server/server.mjs add ryan
node server/server.mjs add aidan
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

#### Claude Code

```
/plugin marketplace add ryanmathew404/medium
/plugin install medium@medium
```

Enter the server address and your own token when asked, then restart Claude Code. If it doesn't ask, or you need to change them later, run `/plugin configure medium@medium`.

The first time Claude uses one of Medium's tools, you can choose to always allow it. Leave `tell_teammate` and `ask_teammate` on ask if you want to check what is sent. Always allowing `open_request` and `answer_request` is fine, because they show you their own prompt every time.

#### Pi or OpenCode 2

First save the server address and your own token in a file called `.medium.json` in your home folder (`C:\Users\you` on Windows, `~` elsewhere). Both programs read it. Don't put it in the repo, because the token is private.

```json
{ "server": "http://localhost:4747", "token": "your-token" }
```

You can set `MEDIUM_SERVER` and `MEDIUM_TOKEN` as environment variables instead.

Then install it and restart the program:

```
pi install git:github.com/ryanmathew404/medium
```

```
opencode plugin add github:ryanmathew404/medium
```

Neither one asks you before the agent shares a status or sends a message, question or task to a teammate. Taking on a teammate's request and answering it always needs your approval.

Small local models may forget to share a status or to ask you about a held-back edit. File tracking and holding back an edit don't depend on the model.

### 4. Check that it works

Open your agent in the shared repo and ask "what is my team working on?" If the server can't be reached, you'll see a "team updates are off" notice and it carries on as normal.

## Updating

Update the server first: run `git pull` in the `medium` folder and start it again. Then each person updates their plugin and restarts their agent:

| Agent | Run |
|---|---|
| Claude Code | `claude plugin marketplace update medium`, then `claude plugin update medium@medium` |
| Pi | `pi update git:github.com/ryanmathew404/medium` |
| OpenCode 2 | `opencode plugin update github:ryanmathew404/medium` |

## What gets shared

| Shared with your team | Never sent |
|---|---|
| Your name, repo name and branch | What's inside your files |
| Your status line, messages, decisions, questions and tasks, as written by your agent, and answers you approved | Your full prompts and your agent's replies |
| Names of changed files that aren't merged, except those ignored by git | Your AI account login |

All of it goes only to the server you run. Teammates' text is always marked as information rather than instructions, and agents are told never to act on it unless you approve a request. That lowers the risk but can't remove it, so only give tokens to people you trust.

## Limits

- Files changed by shell commands are tracked, but they aren't held back first. On Windows, neither are files opened through a network path such as `\\computer\share`.
- An answer isn't instant. The other person has to be there to approve it, and your agent hears about it the next time it works or gets a prompt.
- Everyone needs version 0.4.0 for questions and tasks, including the server. Someone on an older version never sees them.
- It doesn't lock or merge anything. You still use branches and pull requests.
- A file saved without real changes can show as changed until the next `git status`.
- A squash-merged branch shows as unmerged until you delete it locally, or for up to 7 days.
- If you use two computers, add each one under its own name, such as `ryan-laptop`.
- OpenCode 1 isn't supported. Neither are other agents, such as Codex, yet.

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
- [`plugin/core.mjs`](plugin/core.mjs): the part every agent shares
- [`plugin/medium.mjs`](plugin/medium.mjs), [`pi.mjs`](plugin/pi.mjs) and [`opencode.mjs`](plugin/opencode.mjs): connect it to Claude Code, Pi and OpenCode
- [`docs/SPEC.md`](docs/SPEC.md): the design and the reasons behind it

To try local changes, run `claude --plugin-dir ./plugin` or `pi -e ./plugin/pi.mjs`, or add this folder's full path to `plugins` in your OpenCode config.

## License

[MIT](LICENSE)

This project has no connection to Medium.com.
