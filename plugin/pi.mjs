// Connects Medium to Pi. Install with: pi install git:github.com/ryanmathew404/medium
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { callTool, createSessions, TOOLS } from './core.mjs';

const PREFIX = 'medium_';
const CHOICES = { Yes: 'yes', No: 'no', 'Decide later': 'later' };

export default function medium(pi) {
  const sessions = createSessions(PREFIX);
  const idOf = (ctx) => ctx.sessionManager.getSessionId();
  // Hidden from the screen: the agent passes on what its user needs to know.
  const message = (content) => ({ customType: 'medium', content, display: false });

  for (const { name, description, inputSchema } of TOOLS) {
    pi.registerTool({
      name: PREFIX + name, label: `Medium ${name.replaceAll('_', ' ')}`, description, parameters: inputSchema,
      async execute(_id, params, signal, _onUpdate, ctx) {
        const ask = async (question) => ctx.hasUI ? CHOICES[await ctx.ui.select(question, Object.keys(CHOICES), { signal })] ?? 'later' : undefined;
        return { content: [{ type: 'text', text: await callTool(name, params, ctx.cwd, ask, PREFIX) }], details: {} };
      },
    });
  }

  pi.on('before_agent_start', async (_event, ctx) => {
    const { context, notice } = await sessions.prompt(idOf(ctx), ctx.cwd);
    if (notice) ctx.ui.notify(notice, 'warning');
    if (context) return { message: message(context) };
  });

  pi.on('tool_call', async (event, ctx) => {
    if (!['edit', 'write'].includes(event.toolName) || typeof event.input.path !== 'string') return;
    const reason = await sessions.check(idOf(ctx), resolve(ctx.cwd, event.input.path.replace(/^~(?=[\\/])/, homedir())));
    if (reason) return { block: true, reason };
  });

  pi.on('tool_result', (event, ctx) => {
    if (!['edit', 'write', 'bash', 'powershell'].includes(event.toolName)) return;
    void sessions.changed(idOf(ctx), ctx.cwd, (news) => pi.sendMessage(message(news)));
  });

  pi.on('session_compact', (_event, ctx) => { sessions.forget(idOf(ctx)); });
}
