// Connects Medium to OpenCode 2. Install with: opencode plugin add github:ryanmathew404/medium
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { callTool, createSessions, TOOLS } from './core.mjs';

const PREFIX = 'medium_';

// Most models edit with a path. Some send a patch, which names its files on lines of their own.
function filesIn(input) {
  if (typeof input?.path === 'string') return [input.path];
  if (typeof input?.patchText !== 'string') return [];
  return [...input.patchText.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): *(.+?)\s*$/gm)].map((line) => line[1]);
}

// Shows the user a form. A form is used because OpenCode's permission prompts can be set to approve themselves.
async function askUser(form, sessionID, signal, message) {
  const { id: formID } = await form.create({
    sessionID, title: 'Medium',
    fields: [{
      key: 'choice', type: 'string', title: message, required: true, custom: false,
      options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'later', label: 'Decide later' }],
    }],
  });
  for (;;) {
    if (signal.aborted) {
      await form.cancel({ sessionID, formID }).catch(() => {});
      return 'later';
    }
    const { state } = await form.get({ sessionID, formID });
    if (state.status === 'answered') return state.answer.choice;
    if (state.status === 'cancelled') return 'later';
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

export default {
  id: 'medium',
  async setup(ctx) {
    const cwd = ctx.location.directory;
    const sessions = createSessions(PREFIX);
    const waiting = new Map(); // session -> news that arrived while the agent was working

    await ctx.tool.transform((editor) => {
      for (const { name, description, inputSchema } of TOOLS) {
        editor.add({
          name: PREFIX + name, description, input: inputSchema, options: { codemode: false },
          execute: async (input, { sessionID, signal }) => ({
            content: await callTool(name, input, cwd, (message) => askUser(ctx.session.form, sessionID, signal, message), PREFIX),
          }),
        });
      }
    });

    // Runs before each request to the model. What is pushed here stays in the session's history.
    // ponytail: OpenCode calls this hook experimental. If it goes away, use its "context" hook.
    await ctx.session.hook('experimental.step', async ({ sessionID, first, messages }) => {
      if (first || !sessions.knows(sessionID)) {
        const { context, notice } = await sessions.prompt(sessionID, cwd);
        if (notice) messages.push({ text: notice, description: notice }); // the description shows it to the user
        if (context) messages.push({ text: context });
      }
      for (const text of waiting.get(sessionID) ?? []) messages.push({ text });
      waiting.delete(sessionID);
    });

    await ctx.tool.hook('execute.before', async ({ tool, sessionID, input }) => {
      if (!['edit', 'write', 'patch'].includes(tool)) return;
      const reasons = [];
      for (const file of filesIn(input)) {
        const reason = await sessions.check(sessionID, resolve(cwd, file.replace(/^~(?=[\\/])/, homedir())));
        if (reason) reasons.push(reason);
      }
      if (reasons.length) throw new Error(reasons.join('\n\n')); // fails this one call, and the agent sees why
    });

    await ctx.tool.hook('execute.after', ({ tool, sessionID }) => {
      if (!['edit', 'write', 'patch', 'shell'].includes(tool)) return;
      void sessions.changed(sessionID, cwd, (news) => waiting.set(sessionID, [...waiting.get(sessionID) ?? [], news]));
    });

    await ctx.session.hook('compaction', ({ sessionID }) => { sessions.forget(sessionID); });
  },
};
