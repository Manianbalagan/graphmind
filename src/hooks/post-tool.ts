#!/usr/bin/env node
import { getOrCreateSession } from '../memory/session-tracker.js';
import { loadProjectContext } from '../graph/project-context.js';
import { handlePostRead } from '../handlers/post-read.js';
import { handlePostWrite } from '../handlers/post-write.js';
import { handlePostBash } from '../handlers/post-bash.js';
import { closeDriver } from '../graph/client.js';

interface HookEvent {
  tool_name: string;
  tool_input: Record<string, unknown>;
  tool_response?: Record<string, unknown>;
}

async function main() {
  let raw = '';
  process.stdin.setEncoding('utf-8');
  for await (const chunk of process.stdin) raw += chunk;

  let event: HookEvent;
  try { event = JSON.parse(raw); }
  catch { return; }

  try {
    const { projectId } = loadProjectContext();
    const sessionId = await getOrCreateSession();
    const { tool_name, tool_input, tool_response } = event;

    if (tool_name === 'Read') {
      await handlePostRead(
        { file_path: tool_input.file_path as string, content: tool_response?.content as string },
        sessionId, projectId
      );
    } else if (tool_name === 'Write' || tool_name === 'Edit') {
      await handlePostWrite(tool_input as Record<string, unknown> & { file_path?: string }, sessionId, projectId);
    } else if (tool_name === 'Bash') {
      await handlePostBash({
        command:   tool_input.command   as string,
        stdout:    tool_response?.stdout    as string,
        stderr:    tool_response?.stderr    as string,
        exit_code: tool_response?.exit_code as number,
      }, sessionId, projectId);
    }
  } catch { /* silently fail */ }
}

main()
  .catch(() => {})
  .finally(() => closeDriver().finally(() => process.exit(0)));
