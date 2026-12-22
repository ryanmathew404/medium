// Connects Medium to Claude Code.
//   node medium.mjs hook   called by Claude Code hooks: reports your files, returns teammates' news
//   node medium.mjs mcp    the tools
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { callTool, checkEdit, TOOLS, update } from './core.mjs';

const VERSIONS = ['2025-11-25', '2025-06-18']; // of the tool protocol, newest first
const MOMENTS = { SessionStart: 'start', UserPromptSubmit: 'prompt', PostToolUse: 'work' };

async function hook() {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const event = input.hook_event_name;
  const say = (output) => console.log(JSON.stringify(output));
  if (event === 'PreToolUse') {
    const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
    const reason = typeof file === 'string' && await checkEdit(input.session_id, file);
    if (reason) say({ hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: reason } });
    return;
  }
  const { context, notice } = await update(input.session_id, input.cwd, MOMENTS[event]);
  if (notice) say({ systemMessage: notice });
  if (context) say({ hookSpecificOutput: { hookEventName: event, additionalContext: context } });
}

function mcp() {
  let canAsk = false;
  const asking = new Map(); // id of a question on the user's screen -> what to do with the answer
  const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  // Claude Code shows this as its own dialog, whatever the permission mode. In a session without a user it cancels it.
  const ask = (message) => canAsk && new Promise((resolve) => {
    const id = `ask-${randomUUID()}`;
    asking.set(id, ({ result }) => resolve({ accept: 'yes', decline: 'no', cancel: 'later' }[result?.action]));
    send({ id, method: 'elicitation/create', params: { message, requestedSchema: { type: 'object', properties: {} } } });
  });
  createInterface({ input: process.stdin }).on('line', async (line) => {
    let request;
    try { request = JSON.parse(line); } catch { return; }
    const { id, method, params } = request;
    if (id === undefined) return; // notifications need no answer
    if (!method) {
      asking.get(id)?.(request);
      asking.delete(id);
      return;
    }
    if (method === 'initialize') {
      canAsk = !!params?.capabilities?.elicitation;
      send({ id, result: { protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'medium', version: '0.4.0' } } });
    } else if (method === 'ping') {
      send({ id, result: {} });
    } else if (method === 'tools/list') {
      send({ id, result: { tools: TOOLS } });
    } else if (method === 'tools/call') {
      try {
        send({ id, result: { content: [{ type: 'text', text: await callTool(params?.name, params?.arguments, process.env.CLAUDE_PROJECT_DIR || process.cwd(), ask) }] } });
      } catch (error) {
        send({ id, result: { isError: true, content: [{ type: 'text', text: `Medium: ${error.message}.` }] } });
      }
    } else {
      send({ id, error: { code: -32601, message: 'method not found' } });
    }
  });
}

if (process.argv[2] === 'hook') await hook();
else if (process.argv[2] === 'mcp') mcp();
