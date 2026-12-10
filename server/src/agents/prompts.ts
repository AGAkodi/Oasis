import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type AgentRole = 'bull' | 'bear' | 'judge';

/** Prompt versions in use. Changing a prompt means adding a new file and bumping this. */
export const PROMPT_VERSIONS: Record<AgentRole, string> = { bull: 'v1', bear: 'v1', judge: 'v1' };
const RULES_VERSION = 'v1';

/** Stored with every grade. */
export const PROMPT_VERSION_TAG = `bull.${PROMPT_VERSIONS.bull}+bear.${PROMPT_VERSIONS.bear}+judge.${PROMPT_VERSIONS.judge}+rules.${RULES_VERSION}`;

const dir = join(dirname(fileURLToPath(import.meta.url)), 'prompts');
const cache = new Map<string, string>();

function read(file: string): string {
  let text = cache.get(file);
  if (text === undefined) {
    text = readFileSync(join(dir, file), 'utf8');
    cache.set(file, text);
  }
  return text;
}

export function loadPrompt(role: AgentRole): string {
  return read(`${role}.${PROMPT_VERSIONS[role]}.md`).replace(
    '{{RULES}}',
    read(`_rules.${RULES_VERSION}.md`),
  );
}
