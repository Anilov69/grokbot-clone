/**
 * Import an agent: parse a Grokbot agent JSON (canonical or bare), or a Markdown
 * agent file with optional YAML front matter, into a bot draft.
 *
 * Pure and dependency-free so it can be unit tested without a database.
 */

export const MAX_IMPORT_BYTES = 256 * 1024;
export const MAX_INSTRUCTIONS = 8000;
export const MAX_DESCRIPTION = 500;
export const MAX_LABEL = 60;
export const MAX_NAME = 60;

export const EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;
export type Effort = (typeof EFFORTS)[number];

export interface AgentDraft {
  name: string;
  label?: string;
  description?: string;
  instructions?: string;
  effort?: Effort;
  mode?: 'personal' | 'teammate';
  avatarShape?: string;
  avatarColor?: string;
}

export interface AgentImport {
  draft: AgentDraft;
  warnings: string[];
}

export interface FieldError {
  field: string;
  message: string;
}

export class AgentImportError extends Error {
  constructor(public status: 400 | 413, public errors: FieldError[]) {
    super(errors[0]?.message ?? 'Invalid agent file');
  }
}

/** Identity/control fields that are never imported from a file. */
const CONTROL_FIELDS = ['id', 'userId', 'user_id', 'isPrimary', 'is_primary', 'hidden', 'parentBotId', 'parent_bot_id', 'kind', 'members', 'pinned', 'generation', 'unread', 'createdAt', 'updatedAt'];

const KNOWN_JSON = ['format', 'version', 'name', 'label', 'description', 'instructions', 'effort', 'mode', 'avatarShape', 'avatarColor', 'model'];

function fail(field: string, message: string): never {
  throw new AgentImportError(400, [{ field, message }]);
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function len(s: string): number {
  return [...s].length;
}

function checkLengths(d: AgentDraft): void {
  if (len(d.label ?? '') > MAX_LABEL) fail('label', `The label is ${len(d.label!)} characters; the limit is ${MAX_LABEL}.`);
  if (len(d.description ?? '') > MAX_DESCRIPTION) fail('description', `The description is ${len(d.description!)} characters; the limit is ${MAX_DESCRIPTION}.`);
  if (len(d.instructions ?? '') > MAX_INSTRUCTIONS) fail('instructions', `Instructions are ${len(d.instructions!)} characters; the limit is ${MAX_INSTRUCTIONS}.`);
  if (len(d.name) > MAX_NAME) fail('name', `The name is ${len(d.name)} characters; the limit is ${MAX_NAME}.`);
}

function fromObject(raw: Record<string, unknown>, warnings: string[], defaultName?: string): AgentDraft {
  // Unwrap a single { agent: {...} } or { bot: {...} } envelope.
  for (const key of ['agent', 'bot']) {
    const inner = raw[key];
    if (inner && typeof inner === 'object' && !Array.isArray(inner) && Object.keys(raw).length === 1) {
      raw = inner as Record<string, unknown>;
    }
  }

  if (raw.format !== undefined && raw.format !== 'grokbot.agent') fail('format', `Unsupported format "${String(raw.format)}"; expected "grokbot.agent".`);
  if (raw.version !== undefined && raw.version !== 1) fail('version', `Unsupported version ${String(raw.version)}; only version 1 is supported.`);

  for (const key of CONTROL_FIELDS) {
    if (key in raw) warnings.push(`"${key}" was ignored: it is set by the server, not imported.`);
  }
  if (raw.model !== undefined) {
    warnings.push(`model "${String(raw.model)}" ignored: the model is a provider setting shared by all your Bots.`);
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_JSON.includes(key) && !CONTROL_FIELDS.includes(key)) warnings.push(`Unknown field "${key}" was ignored.`);
  }

  const name = (str(raw.name) ?? defaultName ?? '').trim();
  if (!name) fail('name', 'The agent needs a name (1–60 characters).');

  const draft: AgentDraft = { name };
  const label = str(raw.label);
  if (label !== undefined) draft.label = label;
  const description = str(raw.description);
  if (description !== undefined) draft.description = description;
  const instructions = str(raw.instructions);
  if (instructions !== undefined) draft.instructions = instructions;

  if (raw.effort !== undefined) {
    if (!EFFORTS.includes(raw.effort as Effort)) fail('effort', `Invalid effort "${String(raw.effort)}"; use one of ${EFFORTS.join(', ')}.`);
    draft.effort = raw.effort as Effort;
  }
  if (raw.mode !== undefined) {
    if (raw.mode !== 'personal' && raw.mode !== 'teammate') fail('mode', `Invalid mode "${String(raw.mode)}"; use "personal" or "teammate".`);
    draft.mode = raw.mode;
  }
  const shape = str(raw.avatarShape);
  if (shape !== undefined) draft.avatarShape = shape;
  const color = str(raw.avatarColor);
  if (color !== undefined) draft.avatarColor = color;

  checkLengths(draft);
  return draft;
}

/** Minimal scalar-only front matter parser: `key: value` lines between --- fences. */
function splitFrontMatter(text: string): { meta: Record<string, string>; body: string; warnings: string[] } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return null;
  const meta: Record<string, string> = {};
  const warnings: string[] = [];
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) { warnings.push(`Front matter line "${line.trim().slice(0, 40)}" was ignored.`); continue; }
    let value = kv[2].trim();
    if (/^[[{]/.test(value)) { warnings.push(`Front matter "${kv[1]}" is not a simple value and was ignored.`); continue; }
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    meta[kv[1]] = value;
  }
  return { meta, body: text.slice(m[0].length), warnings };
}

export function parseAgentFile(filename: string | undefined, content: string): AgentImport {
  if (typeof content !== 'string') fail('content', 'The file content must be text.');
  if (Buffer.byteLength(content, 'utf8') > MAX_IMPORT_BYTES) {
    throw new AgentImportError(413, [{ field: 'content', message: `The file is larger than ${MAX_IMPORT_BYTES / 1024} KB.` }]);
  }
  if (content.includes('\u0000')) fail('content', 'The file looks binary; upload a text or JSON agent file.');
  if (!content.trim()) fail('content', 'The file is empty.');

  const lower = (filename ?? '').toLowerCase();
  const isMarkdown = lower.endsWith('.md') || lower.endsWith('.markdown') || (!lower.endsWith('.json') && !content.trim().startsWith('{'));

  if (isMarkdown) {
    const baseName = (filename ?? '').replace(/\.(md|markdown)$/i, '').split(/[\\/]/).pop() || undefined;
    const fm = splitFrontMatter(content);
    const warnings: string[] = fm?.warnings ?? [];
    if (!fm) return { draft: fromObject({ name: baseName, instructions: content.trim() }, warnings, baseName ?? 'Imported agent'), warnings };
    const raw: Record<string, unknown> = { ...fm.meta, instructions: fm.body.trim() };
    if (raw.instructions === '') delete raw.instructions;
    return { draft: fromObject(raw, warnings, baseName), warnings };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (e) {
    fail('content', `The file is not valid JSON: ${(e as Error).message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('content', 'The JSON must be an object describing one agent.');
  const warnings: string[] = [];
  return { draft: fromObject(parsed as Record<string, unknown>, warnings), warnings };
}
