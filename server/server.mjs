// Shared server: who is working on what. No dependencies, one SQLite file.
//   node server.mjs                 start (HOST, PORT and MEDIUM_DB are optional)
//   node server.mjs add <name>      create a teammate, print their token once
//   node server.mjs remove <name>   revoke a teammate and delete what they shared
// Every token can see every repo on the server, so run one server per team.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';

const db = new DatabaseSync(process.env.MEDIUM_DB || 'medium.db');
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 3000;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS members (name TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE);
  -- One row per person, repo and branch. rev orders changes, so a session can ask for what is new.
  CREATE TABLE IF NOT EXISTS work (
    id INTEGER PRIMARY KEY, member TEXT NOT NULL REFERENCES members(name) ON DELETE CASCADE,
    repo TEXT NOT NULL, branch TEXT NOT NULL, status TEXT, status_at INTEGER,
    seen_at INTEGER NOT NULL, rev INTEGER NOT NULL DEFAULT 0,
    files_taken_at INTEGER NOT NULL DEFAULT 0, UNIQUE (member, repo, branch));
  CREATE TABLE IF NOT EXISTS files (
    work_id INTEGER NOT NULL REFERENCES work(id) ON DELETE CASCADE,
    path TEXT NOT NULL, mtime INTEGER NOT NULL, changed_at INTEGER NOT NULL, rev INTEGER NOT NULL,
    PRIMARY KEY (work_id, path));
  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY, repo TEXT NOT NULL, member TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('message', 'decision')), text TEXT NOT NULL, at INTEGER NOT NULL, rev INTEGER NOT NULL);
  -- How far each person has read, so a message sent while they were away is there when they return.
  CREATE TABLE IF NOT EXISTS reads (
    member TEXT NOT NULL REFERENCES members(name) ON DELETE CASCADE,
    repo TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (member, repo));
  -- What one person asks of another's agent. state: waiting -> accepted -> done, or waiting -> declined.
  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, repo TEXT NOT NULL,
    sender TEXT NOT NULL REFERENCES members(name) ON DELETE CASCADE,
    recipient TEXT NOT NULL REFERENCES members(name) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('question', 'task')), text TEXT NOT NULL, answer TEXT,
    state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'accepted', 'declined', 'done')),
    at INTEGER NOT NULL, rev INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS counter (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL);
  INSERT OR IGNORE INTO counter VALUES (1, 0);
`);

const memberOf = (token) => db.prepare('SELECT name FROM members WHERE token_hash = ?').get(hash(token))?.name;
const hash = (token) => createHash('sha256').update(token).digest('hex');
const nextRev = () => db.prepare('UPDATE counter SET rev = rev + 1 RETURNING rev').get().rev;

class BadRequest extends Error {}
class Unauthorized extends Error {}

function text(value, name, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new BadRequest(`${name} must be text of 1 to ${max} characters`);
  }
  return value.trim();
}

// Saves what a teammate reports. `files` is their full list of unmerged files, so merged or
// undone files drop off without a separate message.
function report(member, body) {
  const repo = text(body.repo, 'repo', 300);
  const branch = text(body.branch, 'branch', 250);
  const now = Date.now();
  const { id, lastTaken } = db.prepare(`INSERT INTO work (member, repo, branch, seen_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (member, repo, branch) DO UPDATE SET seen_at = excluded.seen_at RETURNING id, files_taken_at AS lastTaken`)
    .get(member, repo, branch, now);

  if (body.openBranches !== undefined) {
    if (!Array.isArray(body.openBranches)) throw new BadRequest('openBranches must be a list');
    const open = new Set([branch, ...body.openBranches]);
    for (const row of db.prepare('SELECT id, branch FROM work WHERE member = ? AND repo = ?').all(member, repo)) {
      if (!open.has(row.branch)) db.prepare('DELETE FROM work WHERE id = ?').run(row.id);
    }
  }
  if (body.status !== undefined) {
    db.prepare('UPDATE work SET status = ?, status_at = ?, rev = ? WHERE id = ?')
      .run(text(body.status, 'status', 300), now, nextRev(), id);
  }
  // Reports can arrive out of order, so skip a file list taken just before the one we have.
  // A much older time means the sender's clock was corrected, so believe it.
  const takenAt = Number.isSafeInteger(body.takenAt) ? body.takenAt : lastTaken;
  const late = takenAt < lastTaken && lastTaken - takenAt < 60000;
  if (body.files !== undefined && !late) {
    db.prepare('UPDATE work SET files_taken_at = ? WHERE id = ?').run(takenAt, id);
    if (!Array.isArray(body.files) || body.files.length > 500) throw new BadRequest('files must be a list of at most 500');
    const old = new Map(db.prepare('SELECT path, mtime FROM files WHERE work_id = ?').all(id).map((f) => [f.path, f.mtime]));
    const rev = nextRev();
    const save = db.prepare('INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?, ?)');
    for (const file of body.files) {
      const path = text(file?.path, 'path', 500);
      if (!Number.isSafeInteger(file.mtime) || !Number.isSafeInteger(file.age)) throw new BadRequest('mtime and age must be whole numbers');
      // The sender gives an age, not a time, so two computers with different clocks still agree.
      if (old.get(path) !== file.mtime) save.run(id, path, file.mtime, now - Math.max(0, file.age), rev);
      old.delete(path);
    }
    const drop = db.prepare('DELETE FROM files WHERE work_id = ? AND path = ?');
    for (const path of old.keys()) drop.run(id, path);
  }
}

// Everyone else's work on this repo. With `since`, only what changed after that rev.
function team(member, repo, since) {
  const now = Date.now();
  const rows = db.prepare(`SELECT id, member, branch, status, status_at, seen_at, rev FROM work
    WHERE repo = ? AND member <> ? AND seen_at > ? ORDER BY seen_at DESC`).all(repo, member, now - 7 * 86400e3);
  const filesOf = db.prepare('SELECT path, changed_at FROM files WHERE work_id = ? AND rev > ? ORDER BY changed_at DESC');
  const work = rows.map((row) => ({
    member: row.member, branch: row.branch, status: row.status, statusIsNew: row.status !== null && row.rev > since,
    statusAge: row.status_at === null ? null : now - row.status_at, seenAge: now - row.seen_at,
    files: filesOf.all(row.id, since).map((f) => ({ path: f.path, age: now - f.changed_at })),
  }));
  return {
    rev: db.prepare('SELECT rev FROM counter').get().rev,
    work: since > 0 ? work.filter((w) => w.statusIsNew || w.files.length) : work,
  };
}

function addNote(member, repo, note) {
  if (!['message', 'decision'].includes(note?.kind)) throw new BadRequest('kind must be message or decision');
  db.prepare('INSERT INTO notes (repo, member, kind, text, at, rev) VALUES (?, ?, ?, ?, ?, ?)')
    .run(repo, member, note.kind, text(note.text, 'text', 500), Date.now(), nextRev());
}

// With `since`: teammates' notes after that rev. Without: the latest decisions, including your own,
// plus teammates' messages that are unread or less than a day old.
function notes(member, repo, since) {
  const now = Date.now();
  const columns = 'SELECT member, kind, text, at FROM notes WHERE repo = ?';
  const rows = since > 0
    ? db.prepare(`${columns} AND member <> ? AND rev > ? ORDER BY rev DESC LIMIT 20`).all(repo, member, since)
    : [
      ...db.prepare(`${columns} AND kind = 'message' AND member <> ? AND (at > ? OR rev >
          coalesce((SELECT rev FROM reads WHERE member = ? AND repo = ?), 0)) ORDER BY rev DESC LIMIT 20`)
        .all(repo, member, now - 86400e3, member, repo),
      ...db.prepare(`${columns} AND kind = 'decision' ORDER BY rev DESC LIMIT 20`).all(repo),
    ];
  return rows.map((n) => ({ member: n.member, mine: n.member === member, kind: n.kind, text: n.text, age: now - n.at }));
}

const OPEN_DAYS = 30 * 86400e3; // an open request is shown this long
const REQUEST = 'id, sender, recipient, kind, text, state, answer, at';
const showRequest = (member, r) => ({
  id: r.id, mine: r.sender === member, member: r.sender === member ? r.recipient : r.sender,
  kind: r.kind, text: r.text, state: r.state, answer: r.answer, age: Date.now() - r.at,
});

// Problems are codes, because the plugin shows only its own words.
function addRequest(member, repo, ask) {
  if (!['question', 'task'].includes(ask?.kind)) throw new BadRequest('kind must be question or task');
  const words = text(ask.text, 'text', 1000);
  const to = db.prepare('SELECT name FROM members WHERE name = ? COLLATE NOCASE ORDER BY name = ? DESC')
    .get(text(ask.to, 'to', 40), ask.to)?.name;
  if (!to) return { problem: 'unknown' };
  if (to === member) return { problem: 'self' };
  // Each one interrupts a person, so nobody can pile them up. Counts only the ones still shown.
  const { waiting } = db.prepare("SELECT count(*) AS waiting FROM requests WHERE repo = ? AND sender = ? AND recipient = ? AND state = 'waiting' AND at > ?")
    .get(repo, member, to, Date.now() - OPEN_DAYS);
  if (waiting >= 5) return { problem: 'full' };
  return db.prepare('INSERT INTO requests (repo, sender, recipient, kind, text, at, rev) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .get(repo, member, to, ask.kind, words, Date.now(), nextRev());
}

// Only the person who was asked can open or change a request. A step that does not fit its state changes nothing.
function handleRequest(member, repo, { id, action, answer }) {
  if (!Number.isSafeInteger(id)) throw new BadRequest('id must be a whole number');
  const step = { accept: ['waiting', 'accepted'], decline: ['waiting', 'declined'], done: ['accepted', 'done'] }[action];
  if (action !== undefined && !step) throw new BadRequest('action must be accept, decline or done');
  if (step) {
    const words = action === 'done' ? text(answer, 'answer', 2000) : null;
    const fits = db.prepare('SELECT 1 FROM requests WHERE id = ? AND repo = ? AND recipient = ? AND state = ?').get(id, repo, member, step[0]);
    if (fits) db.prepare('UPDATE requests SET state = ?, answer = ?, at = ?, rev = ? WHERE id = ?').run(step[1], words, Date.now(), nextRev(), id);
  }
  const row = db.prepare(`SELECT ${REQUEST} FROM requests WHERE id = ? AND repo = ? AND recipient = ?`).get(id, repo, member);
  return row ? showRequest(member, row) : null;
}

// With `since`: requests the other person has moved on after that rev. Without: every open one from the last
// 30 days, plus your own finished ones that are unread or less than a day old.
function requests(member, repo, since) {
  const now = Date.now();
  const rows = since > 0
    ? db.prepare(`SELECT ${REQUEST} FROM requests WHERE repo = ? AND rev > ?
        AND ((recipient = ? AND state = 'waiting') OR (sender = ? AND state <> 'waiting')) ORDER BY rev DESC LIMIT 20`)
      .all(repo, since, member, member)
    : db.prepare(`SELECT ${REQUEST} FROM requests WHERE repo = ? AND (
        (state IN ('waiting', 'accepted') AND ? IN (sender, recipient) AND at > ?)
        OR (state IN ('declined', 'done') AND sender = ? AND (at > ? OR rev >
          coalesce((SELECT rev FROM reads WHERE member = ? AND repo = ?), 0)))) ORDER BY rev DESC LIMIT 20`)
      .all(repo, member, now - OPEN_DAYS, member, now - 86400e3, member, repo);
  return rows.map((r) => showRequest(member, r));
}

// Teammates with unmerged changes to one file. Case is ignored because Windows and macOS ignore it.
function holders(member, repo, path) {
  const now = Date.now();
  return db.prepare(`SELECT w.member, w.branch, w.status, f.changed_at FROM files f JOIN work w ON w.id = f.work_id
    WHERE w.repo = ? AND w.member <> ? AND w.seen_at > ? AND f.path = ? COLLATE NOCASE ORDER BY f.changed_at DESC`)
    .all(repo, member, now - 7 * 86400e3, path)
    .map((h) => ({ member: h.member, branch: h.branch, status: h.status, age: now - h.changed_at }));
}

function handle(token, body) {
  const repo = text(body.repo, 'repo', 300);
  db.exec('BEGIN IMMEDIATE');
  try {
    // Checked again here because the person may have been removed while the request was arriving.
    const member = memberOf(token);
    if (!member) throw new Unauthorized();
    let since = Number.isSafeInteger(body.since) ? body.since : 0;
    // A session can be ahead of us only if the database was replaced. Show it everything again.
    if (since > db.prepare('SELECT rev FROM counter').get().rev) since = 0;
    if (body.branch !== undefined) report(member, body);
    if (body.note !== undefined) addNote(member, repo, body.note);
    const asked = body.ask === undefined ? undefined : addRequest(member, repo, body.ask);
    const request = body.request === undefined ? undefined : handleRequest(member, repo, body.request ?? {});
    const mine = db.prepare('SELECT status FROM work WHERE member = ? AND repo = ? AND branch = ?')
      .get(member, repo, body.branch ?? '');
    const result = { ...team(member, repo, since), notes: notes(member, repo, since), requests: requests(member, repo, since), myStatus: mine?.status ?? null };
    if (asked) result.asked = asked;
    if (request !== undefined) result.request = request;
    if (body.checkPath !== undefined) result.holders = holders(member, repo, text(body.checkPath, 'checkPath', 500));
    if (body.markRead === true) {
      db.prepare('INSERT OR REPLACE INTO reads VALUES (?, ?, ?)').run(member, repo, result.rev);
    }
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > 512 * 1024) throw new BadRequest('request is too large');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object') return body;
  } catch { /* reported below */ }
  throw new BadRequest('body must be a JSON object');
}

function start() {
  const server = createServer(async (req, res) => {
    const reply = (code, body) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    try {
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (!token || !memberOf(token)) throw new Unauthorized();
      if (req.method !== 'POST' || req.url !== '/sync') return reply(404, { error: 'not found' });
      reply(200, handle(token, await readJson(req)));
    } catch (error) {
      if (error instanceof Unauthorized) return reply(401, { error: 'unknown token' });
      if (error instanceof BadRequest) return reply(400, { error: error.message });
      console.error(error);
      reply(500, { error: 'server error' });
    }
  });
  server.listen(Number(process.env.PORT ?? 4747), process.env.HOST || '127.0.0.1', () => {
    const { address, port } = server.address();
    console.log(`medium server on http://${address}:${port}`);
  });
}

const [command, name] = process.argv.slice(2);
if (command === 'add' && /^[\w-]{1,40}$/.test(name ?? '')) {
  const token = randomBytes(32).toString('base64url');
  try {
    db.prepare('INSERT INTO members VALUES (?, ?)').run(name, hash(token));
    console.log(token);
  } catch {
    console.error(`${name} already exists. Remove them first to get a new token.`);
    process.exitCode = 1;
  }
} else if (command === 'remove' && name) {
  db.exec('BEGIN IMMEDIATE');
  db.prepare('DELETE FROM notes WHERE member = ?').run(name);
  const { changes } = db.prepare('DELETE FROM members WHERE name = ?').run(name); // the rest goes with it
  db.exec('COMMIT');
  console.log(changes ? `Removed ${name}.` : `No teammate called ${name}.`);
} else if (command === undefined) {
  start();
} else {
  console.error('Usage: node server.mjs [add <name> | remove <name>]\nNames use letters, numbers, - and _.');
  process.exitCode = 1;
}
