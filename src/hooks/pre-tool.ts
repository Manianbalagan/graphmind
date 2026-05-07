#!/usr/bin/env node
import { getOrCreateSession } from '../memory/session-tracker.js';
import { loadProjectContext } from '../graph/project-context.js';
import { handlePreRead } from '../handlers/pre-read.js';
import { handlePreWrite } from '../handlers/pre-write.js';
import { handlePreBash } from '../handlers/pre-bash.js';
import { closeDriver } from '../graph/client.js';

interface HookEvent {
  tool_name: string;
  tool_input: Record<string, unknown>;
  session_id?: string;
}

async function main() {
  let raw = '';
  process.stdin.setEncoding('utf-8');
  for await (const chunk of process.stdin) raw += chunk;

  let event: HookEvent;
  try { event = JSON.parse(raw); }
  catch { process.stdout.write(JSON.stringify({ decision: 'continue' })); return; }

  try {
    const { projectId } = loadProjectContext();
    const sessionId = await getOrCreateSession();
    const { tool_name, tool_input } = event;

    let response;
    if (tool_name === 'Read') {
      response = await handlePreRead(tool_input as { file_path: string }, sessionId, projectId);
    } else if (tool_name === 'Write' || tool_name === 'Edit') {
      response = await handlePreWrite(tool_input as { file_path?: string; content?: string }, sessionId, projectId);
    } else if (tool_name === 'Bash') {
      response = await handlePreBash(tool_input as { command: string }, sessionId, projectId);
    } else {
      response = { decision: 'continue' as const };
    }

    process.stdout.write(JSON.stringify(response));
  } catch {
    process.stdout.write(JSON.stringify({ decision: 'continue' }));
  }
}

main()
  .catch(() => { process.stdout.write(JSON.stringify({ decision: 'continue' })); })
  .finally(() => closeDriver().finally(() => process.exit(0)));
