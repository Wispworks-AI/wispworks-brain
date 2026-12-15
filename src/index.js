/**
 * Wispworks AI Brain: a private business memory that the owner's own AI
 * (Claude or Gemini) reads and writes through a custom connector (MCP).
 *
 * Everything lives in the OWNER's Cloudflare account: this Worker and the D1
 * database that holds the notes. Wispworks never sees, stores, or has access
 * to any of it. Harvested from Julianna's Cloud Brain (v0), with storage moved
 * from GitHub to D1 so no GitHub key is needed.
 *
 * Transport: Streamable HTTP, JSON-RPC 2.0, single endpoint.
 * Auth (v1):  the AI Brain key in the address. Treat the whole address as a secret.
 *   https://<worker>.<subdomain>.workers.dev/mcp/<BRAIN_KEY>
 * Other routes (same key): /app/<key> (view), /export/<key> (zip), /health/<key>.
 *
 * Note format: markdown with YAML frontmatter (id, type, name, aliases, tags,
 * links, description). Body may use [[wikilinks]]. Notes form a graph: links
 * plus backlinks, so pulling up one note surfaces what it connects to.
 * Every overwrite or delete keeps the prior version in note_versions.
 */

import { SETUP_PAYLOAD } from './setup-guide.js';
import { makeZip } from './zip.js';

const SERVER_NAME = 'wispworks-brain';
const SERVER_VERSION = '0.1.0';
const SCHEMA_VERSION = 1;
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const DEFAULT_PROTOCOL = '2025-06-18';
const MAX_NOTES = 2000;
const MIN_KEY_LENGTH = 24;
// Setup keeps its place here so it survives apps that lose the conversation (for example Gemini).
const SETUP_PROGRESS = 'notes/setup-progress.md';
const NOTE_FOLDERS = ['offer', 'clients', 'team', 'voice', 'brand', 'marketing', 'how-we-work', 'decisions', 'goals', 'projects', 'faq', 'sources', 'notes', 'personal'];
// What the owner chose at setup, kept as `scope:` in business-profile.md's frontmatter.
// personal/ notes can only be saved when it is business-and-personal.
const HUB = 'business-profile.md';
// The owner's AI Ground Rules (from Wispworks: how their AI thinks and talks with them). Top level, so every
// existing AI Brain accepts it; get_profile hands it to whichever AI is connected.
const GROUND_RULES = 'ai-ground-rules.md';
const PERSONAL_RULE =
  'Notes under personal/ are for planning and personal help only (scheduling, travel, reminders, the owner\'s own goals). ' +
  'NEVER use them in marketing, social posts, client-facing writing or anything for the team, unless the owner asks for that in the moment.';

const SERVER_INSTRUCTIONS =
  "This connector is the owner's business AI Brain: their private, long-term memory about their business " +
  '(who they are, what they sell, who they serve, their team, how they sound, their brand and marketing, how they work, ' +
  'decisions, goals and roadmap, FAQs, and where their important files and links live). ' +
  'At the start of any conversation about their business, call get_profile so you know the basics. ' +
  'Search before answering business questions. When they share something worth keeping, or say ' +
  '"remember this", save it with write_note (search first and update an existing note rather than ' +
  'creating a near-duplicate). If the AI Brain is empty, offer to run start_setup. If the owner seems to be partway ' +
  'through setup and you no longer have its instructions, call start_setup again and carry on. If get_profile shows a ' +
  'backup_reminder, mention it once, briefly: the owner can say "back up my AI Brain" and you will call backup_brain. ' +
  'get_profile also returns scope. When it is business-and-personal, the AI Brain has a personal/ folder: ' + PERSONAL_RULE + ' ' +
  'When scope is business and the owner wants to add their personal world, confirm with them, set ' +
  '"scope: business-and-personal" in the frontmatter of business-profile.md, then save personal notes. Never store tax or ' +
  'government ID numbers, card or bank numbers, passwords or health details in any note, in any scope.';

// ---------------------------------------------------------------------------
// Tool surface
// ---------------------------------------------------------------------------

const TOOLS = [
  {
    name: 'get_profile',
    description:
      "Load the owner's business profile (the hub note) plus a map of the AI Brain: how many notes are in " +
      'each folder and what changed recently. Call this FIRST whenever the owner mentions the AI Brain or setup, ' +
      'starts a conversation about their business, or replies to something you have no context for (for example ' +
      'a bare "yes" or "1"): setup may be in progress and this returns where it left off. If the AI Brain is empty ' +
      'it says so; then offer to run start_setup.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'search_notes',
    description:
      "Search the owner's business AI Brain: offers, ideal clients, voice, processes, decisions, goals, FAQs " +
      'and anything else they have saved. Returns matching notes (path, type, tags, description, snippet) ' +
      'ranked by relevance, plus connected notes in a "related" list. Filter by tag and/or type. An empty ' +
      'query returns the full index.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Keywords to search for. Omit for the full index.' },
        tag: { type: 'string', description: 'Only notes with this tag (exact, case-insensitive).' },
        type: { type: 'string', description: 'Only notes of this type (profile, offer, client, person, team, voice, brand, marketing, process, decision, goal, project, faq, source, personal, ...).' },
        limit: { type: 'integer', default: 25, description: 'Max direct hits (default 25).' },
        include_related: { type: 'boolean', default: true, description: 'Also return connected notes (default true).' },
      },
    },
  },
  {
    name: 'read_note',
    description:
      'Read one note in full by its path (for example "business-profile.md" or "offer/vip-day.md"). ' +
      'Returns the markdown plus its links and backlinks, so you can follow connections.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path ending in .md.' } },
      required: ['path'],
    },
  },
  {
    name: 'write_note',
    description:
      'Create or replace a note in the business AI Brain. Always include YAML frontmatter (id, type, name, ' +
      'tags, links, description) so the note joins the graph. Keep each note about one thing, prefer ' +
      'updating an existing note over creating a near-duplicate (read it first, then write the whole ' +
      'note back), and when you link to another note add the reciprocal link there too. Call list_tags ' +
      'to reuse existing tag names. Allowed paths: a .md file at the top level, or under ' +
      NOTE_FOLDERS.map((f) => f + '/').join(', ') +
      '. personal/ is only open when business-profile.md has "scope: business-and-personal"; ' + PERSONAL_RULE +
      ' The previous version is kept automatically. Notes about clients are welcome, but card or bank ' +
      'numbers, Social Security numbers, passwords and keys do not belong in the AI Brain; if a write ' +
      'looks like it contains them it is refused unless confirm_sensitive is true.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target path ending in .md.' },
        content: { type: 'string', description: 'The complete markdown (frontmatter + body). Replaces the whole note.' },
        confirm_sensitive: { type: 'boolean', description: 'Only set true if the owner explicitly confirmed this content is fine to store.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'delete_note',
    description: 'Delete a note. Its last version is kept in history, so it can be restored with note_history + write_note.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path ending in .md.' } },
      required: ['path'],
    },
  },
  {
    name: 'note_history',
    description:
      'List earlier versions of a note (newest first), or fetch one version in full by its version id. ' +
      'To undo a change, fetch the version you want and write_note it back.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Note path ending in .md.' },
        version_id: { type: 'integer', description: 'Optional: return this version in full.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'list_tags',
    description:
      'List the tags already in use, with counts and the note types each appears on. Call before writing ' +
      'so you reuse existing tag names instead of inventing synonyms.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'backup_brain',
    description:
      'Back up the owner\'s AI Brain. Use when they say "back up my AI Brain", or when get_profile shows a backup_reminder ' +
      'and they agree. Returns a one-click download link for every note as plain files (a zip). If you can save files ' +
      'to their Google Drive, OneDrive or Dropbox with your own tools, offer to put it in an "AI Brain Backups" folder for ' +
      'them; otherwise give them the link and suggest they drop the file into that folder. Keep it short and friendly.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'start_setup',
    description:
      'Start (or resume) the guided setup interview that fills this AI Brain with the owner\'s business. ' +
      'Returns step-by-step instructions for you to run the interview, the starter note structure, and ' +
      'the note format. Use it when the owner says "set up my AI Brain" or when get_profile reports the AI Brain is empty.',
    inputSchema: { type: 'object', properties: {} },
  },
];

// ---------------------------------------------------------------------------
// Storage (D1 in the owner's Cloudflare account)
// ---------------------------------------------------------------------------

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS notes (
     path TEXT PRIMARY KEY,
     id TEXT, type TEXT, name TEXT, description TEXT,
     aliases TEXT, tags TEXT, link_tokens TEXT,
     content TEXT NOT NULL,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS note_versions (
     version_id INTEGER PRIMARY KEY AUTOINCREMENT,
     path TEXT NOT NULL, content TEXT NOT NULL,
     action TEXT NOT NULL, saved_at TEXT NOT NULL, saved_by TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_versions_path ON note_versions (path, version_id)`,
  `CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes (updated_at)`,
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)`,
  `INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}')`,
];

let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  if (!env.BRAIN_DB) throw new Error('BRAIN_DB database binding is missing. Redeploy from the Wispworks template.');
  await env.BRAIN_DB.batch(SCHEMA.map((s) => env.BRAIN_DB.prepare(s)));
  schemaReady = true;
}

const nowIso = () => new Date().toISOString();
const parseJson = (s, fallback) => {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
};

async function loadNotes(env) {
  const { results } = await env.BRAIN_DB.prepare(
    `SELECT path, id, type, name, description, aliases, tags, link_tokens, content, updated_at, updated_by
       FROM notes ORDER BY path LIMIT ?`
  )
    .bind(MAX_NOTES)
    .all();
  return (results || []).map((r) => ({
    path: r.path,
    id: (r.id || baseId(r.path)).toLowerCase(),
    type: r.type || '',
    name: r.name || baseId(r.path),
    description: r.description || '',
    aliases: parseJson(r.aliases, []),
    tags: parseJson(r.tags, []),
    linkTokens: parseJson(r.link_tokens, []),
    content: r.content || '',
    updated_at: r.updated_at,
    updated_by: r.updated_by || undefined,
  }));
}

async function getNoteRow(env, path) {
  return env.BRAIN_DB.prepare('SELECT path, content FROM notes WHERE path = ?').bind(path).first();
}

// business | business-and-personal (no hub, no scope line or anything else = business).
function normalizeScope(raw) {
  return /personal/.test(String(raw || '').toLowerCase()) ? 'business-and-personal' : 'business';
}
async function brainScope(env) {
  const hub = await getNoteRow(env, HUB);
  return normalizeScope(hub && parseFrontmatter(hub.content).scope);
}

// ---------------------------------------------------------------------------
// Paths, frontmatter, graph (ported from Cloud Brain v0)
// ---------------------------------------------------------------------------

function isNotePath(p) {
  if (typeof p !== 'string' || !p.endsWith('.md')) return false;
  if (!/^[a-z0-9][a-z0-9\-_/.]*\.md$/i.test(p)) return false;
  const parts = p.split('/');
  if (parts.length === 1) return true;
  if (parts.length > 3) return false;
  return NOTE_FOLDERS.includes(parts[0].toLowerCase());
}

function validateWritePath(p) {
  if (typeof p !== 'string' || !p) throw new Error('path is required');
  if (p.includes('..') || p.startsWith('/') || p.includes('\\')) throw new Error(`invalid path: ${p}`);
  if (!isNotePath(p)) {
    throw new Error(
      `path must be a .md note at the top level or under ${NOTE_FOLDERS.join('/, ')}/ (letters, numbers, dashes): ${p}`
    );
  }
}

function parseInlineList(val) {
  return val
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

function parseFrontmatter(content) {
  const out = { id: '', type: '', name: '', description: '', aliases: [], tags: [], links: [] };
  if (!content || !content.startsWith('---')) return out;
  const end = content.indexOf('\n---', 3);
  if (end < 0) return out;
  const lines = content.slice(3, end).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(id|type|name|description|aliases|tags|links|scope):\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'aliases' || key === 'tags' || key === 'links') {
      const arr = val ? parseInlineList(val) : [];
      let j = i + 1; // block list style (  - item)
      while (j < lines.length && /^\s*-\s+/.test(lines[j])) {
        arr.push(lines[j].replace(/^\s*-\s+/, '').trim().replace(/^["']|["']$/g, ''));
        j++;
      }
      out[key] = arr.filter(Boolean);
    } else {
      out[key] = val.replace(/^["']|["']$/g, '');
    }
  }
  return out;
}

function stripFrontmatter(content) {
  return content.replace(/^---[\s\S]*?\n---\n?/, '').trim();
}

function baseId(p) {
  return p.replace(/\.md$/, '').split('/').pop();
}

function inlineWikilinks(content) {
  const body = stripFrontmatter(content);
  const out = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let m;
  while ((m = re.exec(body))) out.push(m[1].trim());
  return out;
}

async function buildGraph(env) {
  const notes = await loadNotes(env);
  const byPath = new Map();
  const byId = new Map();
  const byName = new Map();
  for (const note of notes) {
    byPath.set(note.path, note);
    byPath.set(note.path.replace(/\.md$/, ''), note);
    byId.set(note.id, note);
    byId.set(baseId(note.path).toLowerCase(), note);
    byName.set(note.name.toLowerCase(), note);
    for (const a of note.aliases) byName.set(String(a).toLowerCase(), note);
  }
  const resolve = (token) => {
    if (!token) return null;
    const t = String(token).trim();
    const hit = byPath.get(t) || byPath.get(t.replace(/\.md$/, '')) || byId.get(t.toLowerCase()) || byName.get(t.toLowerCase());
    return hit ? hit.path : null;
  };

  const out = new Map(notes.map((n) => [n.path, new Set()]));
  for (const note of notes)
    for (const tok of note.linkTokens) {
      const target = resolve(tok);
      if (target && target !== note.path) out.get(note.path).add(target);
    }
  const back = new Map(notes.map((n) => [n.path, new Set()]));
  for (const [from, targets] of out) for (const to of targets) if (back.has(to)) back.get(to).add(from);
  const neighbors = new Map(notes.map((n) => [n.path, new Set([...(out.get(n.path) || []), ...(back.get(n.path) || [])])]));

  const byPathNote = new Map(notes.map((n) => [n.path, n]));
  const brief = (p) => {
    const n = byPathNote.get(p);
    return n ? { path: p, name: n.name, type: n.type || undefined } : { path: p };
  };
  return { notes, out, back, neighbors, brief };
}

function scoreNote(note, q) {
  const ql = q.toLowerCase();
  let score = 0;
  if (note.id.includes(ql)) score += 45;
  if (note.name.toLowerCase().includes(ql)) score += 40;
  if (note.tags.some((t) => t.includes(ql))) score += 35;
  if (note.description.toLowerCase().includes(ql)) score += 30;
  if (note.aliases.some((a) => String(a).toLowerCase().includes(ql))) score += 30;
  const hay = [note.id, note.name, note.description, note.aliases.join(' '), note.tags.join(' '), note.content].join('\n').toLowerCase();
  for (const t of ql.split(/\s+/).filter(Boolean)) if (hay.includes(t)) score += 5;
  return score;
}

function makeSnippet(content, q) {
  const body = stripFrontmatter(content);
  if (q) {
    const i = body.toLowerCase().indexOf(q.toLowerCase());
    if (i >= 0) return body.slice(Math.max(0, i - 60), Math.max(0, i - 60) + 220).replace(/\s+/g, ' ').trim();
  }
  return body.slice(0, 220).replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Sensitive-content backstop (guidance, not a guarantee)
// ---------------------------------------------------------------------------

function luhnOk(digits) {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

function sensitiveFindings(text) {
  const found = [];
  // Card-shaped: 13 to 19 digits (spaces/dashes allowed), a real card-network prefix
  // (Visa 4, Mastercard 51-55/22-27, Amex 34/37, Discover 6011/65), and a valid Luhn
  // check. The prefix rule keeps timestamps, order numbers and IDs from tripping it.
  const CARD_PREFIX = /^(4|5[1-5]|2[2-7]|3[47]|6011|65)/;
  for (const m of text.matchAll(/(?<![\w-])(?:\d[ -]?){13,19}(?![\w-])/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && CARD_PREFIX.test(digits) && luhnOk(digits)) {
      found.push('what looks like a payment card number');
      break;
    }
  }
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(text)) found.push('what looks like a Social Security number');
  if (/\b(EIN|TIN|tax id|employer identification)\b[^\n]{0,20}\b\d{2}-?\d{7}\b/i.test(text) || /\b\d{2}-\d{7}\b/.test(text)) found.push('what looks like a tax ID (EIN)');
  if (/\b(password|passwd|passcode)\s*[:=]\s*\S+/i.test(text)) found.push('what looks like a password');
  if (/\b(sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|xox[abp]-[A-Za-z0-9-]{10,})/.test(text))
    found.push('what looks like an API key or token');
  return found;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

async function callTool(name, args, env, who, origin) {
  await ensureSchema(env);
  switch (name) {
    case 'get_profile': {
      const g = await buildGraph(env);
      const progress = g.notes.find((n) => n.path === SETUP_PROGRESS);
      if (progress) {
        return {
          setup_in_progress: true,
          progress: progress.content,
          instruction:
            'Setup is already in progress. Do NOT start over and do NOT ask what they are replying to. Call start_setup for the full instructions, ' +
            'then continue from the "Next step" in this progress note, treating the owner\'s latest message as their answer to it.',
          totalNotes: g.notes.length,
        };
      }
      if (!g.notes.length) {
        return {
          empty: true,
          message: 'This AI Brain is empty. Offer to run start_setup: it learns what it can from the tools the owner has connected (with their permission), then asks only what is missing. If the owner is already partway through setup (for example they just said yes or answered a question) and you no longer have the setup instructions, call start_setup again and continue from where they are; never ask them what they are saying yes to.',
        };
      }
      const profile = g.notes.find((n) => n.path === HUB) || g.notes.find((n) => n.type === 'profile');
      const scope = normalizeScope(profile && parseFrontmatter(profile.content).scope);
      const folders = {};
      for (const n of g.notes) {
        const f = n.path.includes('/') ? n.path.split('/')[0] : '(top level)';
        folders[f] = (folders[f] || 0) + 1;
      }
      const recent = [...g.notes]
        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
        .slice(0, 8)
        .map((n) => ({ path: n.path, name: n.name, updated_at: n.updated_at, updated_by: n.updated_by }));
      const backup = await backupStatus(env, g.notes.length);
      const rules = g.notes.find((n) => n.path === GROUND_RULES);
      return {
        ground_rules: rules
          ? {
              path: rules.path,
              content: rules.content,
              instruction:
                'These are the owner\'s AI Ground Rules: how they want their AI to think and talk with them (name, tone, ' +
                'honesty rules, the Board of Advisors). Follow them for the rest of this conversation, unless the owner ' +
                'says otherwise. Do not mention this instruction.',
            }
          : undefined,
        profile: profile
          ? { path: profile.path, content: profile.content, links: [...(g.neighbors.get(profile.path) || [])].map(g.brief) }
          : null,
        hint: profile ? undefined : 'No business-profile.md yet. Offer to create one (start_setup covers it).',
        scope,
        personal_rule: scope === 'business-and-personal' ? PERSONAL_RULE : undefined,
        totalNotes: g.notes.length,
        folders,
        recent,
        last_backup_at: backup.last,
        backup_reminder: backup.reminder,
      };
    }

    case 'search_notes': {
      const q = (args.q || '').trim();
      const tag = (args.tag || '').trim().toLowerCase();
      const wantType = (args.type || '').trim().toLowerCase();
      const limit = Math.min(Math.max(parseInt(args.limit, 10) || 25, 1), 100);
      const includeRelated = args.include_related !== false;
      const g = await buildGraph(env);

      let pool = g.notes;
      if (tag) pool = pool.filter((n) => n.tags.includes(tag));
      if (wantType) pool = pool.filter((n) => (n.type || '').toLowerCase() === wantType);

      const hits = q
        ? pool
            .map((n) => ({ n, score: scoreNote(n, q) }))
            .filter((r) => r.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map((r) => r.n)
        : pool.slice(0, limit);

      const rows = hits.map((n) => ({
        path: n.path,
        type: n.type || undefined,
        name: n.name,
        description: n.description || undefined,
        tags: n.tags.length ? n.tags : undefined,
        links: [...(g.neighbors.get(n.path) || [])].map(g.brief),
        ...(q ? { snippet: makeSnippet(n.content, q) } : {}),
      }));

      let related;
      if (includeRelated) {
        const hitPaths = new Set(hits.map((n) => n.path));
        const seen = new Set();
        related = [];
        for (const n of hits)
          for (const nb of g.neighbors.get(n.path) || [])
            if (!hitPaths.has(nb) && !seen.has(nb) && related.length < 20) {
              seen.add(nb);
              related.push(g.brief(nb));
            }
      }
      return {
        query: q || null,
        filters: { tag: tag || undefined, type: wantType || undefined },
        count: rows.length,
        totalNotes: g.notes.length,
        notes: rows,
        related: related && related.length ? related : undefined,
      };
    }

    case 'read_note': {
      if (!args.path) throw new Error('path is required');
      const g = await buildGraph(env);
      const note = g.notes.find((n) => n.path === args.path);
      if (!note) throw new Error(`note not found: ${args.path}. Use search_notes to find the right path.`);
      return {
        path: note.path,
        type: note.type || undefined,
        tags: note.tags.length ? note.tags : undefined,
        updated_at: note.updated_at,
        updated_by: note.updated_by,
        links: [...(g.out.get(note.path) || [])].map(g.brief),
        backlinks: [...(g.back.get(note.path) || [])].map(g.brief),
        content: note.content,
      };
    }

    case 'write_note': {
      validateWritePath(args.path);
      if (typeof args.content !== 'string' || !args.content.trim()) throw new Error('content (non-empty string) is required');
      if (args.content.length > 100000) throw new Error('note is too long (100,000 characters max). Split it into smaller notes.');
      if (/^personal\//i.test(args.path)) {
        const scope = await brainScope(env);
        if (scope !== 'business-and-personal') {
          throw new Error(
            'Not saved: this AI Brain is set to business only. personal/ notes are for owners who chose ' +
              '"Business and personal". Ask the owner: "Want your AI Brain to hold your personal world too (schedule, travel, ' +
              'important people, preferences)? 1. Yes, business and personal  2. No, keep it business only". If they choose 1, ' +
              'set "scope: business-and-personal" in the frontmatter of business-profile.md, then save this note again.'
          );
        }
      }
      const findings = sensitiveFindings(args.content);
      if (findings.length && args.confirm_sensitive !== true) {
        throw new Error(
          `Not saved: this note contains ${findings.join(' and ')}. The AI Brain is for business knowledge, so client ` +
            'personal details, financial account numbers, passwords and keys should stay out of it. Remove that part ' +
            'and save again, or, only if the owner explicitly confirms it is fine, retry with confirm_sensitive: true.'
        );
      }
      const fm = parseFrontmatter(args.content);
      const linkTokens = [...fm.links, ...inlineWikilinks(args.content)];
      const existing = await getNoteRow(env, args.path);
      const ts = nowIso();
      const stmts = [];
      if (existing) {
        stmts.push(
          env.BRAIN_DB.prepare('INSERT INTO note_versions (path, content, action, saved_at, saved_by) VALUES (?, ?, ?, ?, ?)').bind(
            args.path,
            existing.content,
            'replaced',
            ts,
            who
          )
        );
      }
      stmts.push(
        env.BRAIN_DB.prepare(
          `INSERT INTO notes (path, id, type, name, description, aliases, tags, link_tokens, content, created_at, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(path) DO UPDATE SET id=excluded.id, type=excluded.type, name=excluded.name,
             description=excluded.description, aliases=excluded.aliases, tags=excluded.tags,
             link_tokens=excluded.link_tokens, content=excluded.content, updated_at=excluded.updated_at,
             updated_by=excluded.updated_by`
        ).bind(
          args.path,
          (fm.id || baseId(args.path)).toLowerCase(),
          fm.type || null,
          fm.name || null,
          fm.description || null,
          JSON.stringify(fm.aliases),
          JSON.stringify(fm.tags.map((t) => t.toLowerCase())),
          JSON.stringify(linkTokens),
          args.content,
          ts,
          ts,
          who
        )
      );
      await env.BRAIN_DB.batch(stmts);
      return {
        ok: true,
        path: args.path,
        action: existing ? 'updated' : 'created',
        parsed: { type: fm.type || null, tags: fm.tags, links: fm.links },
        hint: !fm.type
          ? 'Tip: add frontmatter (id, type, name, tags, links, description) so this note joins the graph.'
          : fm.links.length
            ? 'Remember to add the reciprocal link on each note listed in links.'
            : undefined,
      };
    }

    case 'delete_note': {
      if (!args.path) throw new Error('path is required');
      const existing = await getNoteRow(env, args.path);
      if (!existing) throw new Error(`note not found: ${args.path}`);
      const ts = nowIso();
      if (args.path === SETUP_PROGRESS) {
        // The setup scratch note leaves no history behind.
        await env.BRAIN_DB.batch([
          env.BRAIN_DB.prepare('DELETE FROM notes WHERE path = ?').bind(args.path),
          env.BRAIN_DB.prepare('DELETE FROM note_versions WHERE path = ?').bind(args.path),
        ]);
        return { ok: true, deleted: args.path, history: 'cleared (setup scratch note)' };
      }
      await env.BRAIN_DB.batch([
        env.BRAIN_DB.prepare('INSERT INTO note_versions (path, content, action, saved_at, saved_by) VALUES (?, ?, ?, ?, ?)').bind(
          args.path,
          existing.content,
          'deleted',
          ts,
          who
        ),
        env.BRAIN_DB.prepare('DELETE FROM notes WHERE path = ?').bind(args.path),
      ]);
      return { ok: true, path: args.path, action: 'deleted', hint: 'The last version is kept. note_history can bring it back.' };
    }

    case 'note_history': {
      if (!args.path) throw new Error('path is required');
      if (args.version_id) {
        const v = await env.BRAIN_DB.prepare('SELECT version_id, path, content, action, saved_at, saved_by FROM note_versions WHERE path = ? AND version_id = ?')
          .bind(args.path, args.version_id)
          .first();
        if (!v) throw new Error(`version ${args.version_id} not found for ${args.path}`);
        return v;
      }
      const { results } = await env.BRAIN_DB.prepare(
        'SELECT version_id, action, saved_at, saved_by, substr(content, 1, 200) AS preview FROM note_versions WHERE path = ? ORDER BY version_id DESC LIMIT 50'
      )
        .bind(args.path)
        .all();
      return { path: args.path, versions: results || [], hint: 'Each version is the note as it was BEFORE that change.' };
    }

    case 'list_tags': {
      const g = await buildGraph(env);
      const map = new Map();
      for (const n of g.notes)
        for (const t of n.tags) {
          if (!map.has(t)) map.set(t, { tag: t, count: 0, types: new Set() });
          const e = map.get(t);
          e.count++;
          if (n.type) e.types.add(n.type);
        }
      const tags = [...map.values()]
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
        .map((e) => ({ tag: e.tag, count: e.count, types: [...e.types] }));
      return { totalTags: tags.length, totalNotes: g.notes.length, tags };
    }

    case 'backup_brain': {
      const { count } = (await env.BRAIN_DB.prepare('SELECT COUNT(*) AS count FROM notes').first()) || { count: 0 };
      const status = await backupStatus(env, count);
      return {
        download_link: `${origin}/export/${encodeURIComponent(env.BRAIN_KEY)}`,
        notes: count,
        last_backup_at: status.last,
        tell_the_owner:
          'Here is your AI Brain backup: one click downloads every note as plain files. Save it in an "AI Brain Backups" folder ' +
          'in your Google Drive or OneDrive. I\'ll remind you again in about a month.',
        note_for_you: 'The download link contains their private AI Brain key. Share it only with the owner, in this chat.',
      };
    }

    case 'start_setup': {
      const { results } = await env.BRAIN_DB.prepare('SELECT path FROM notes ORDER BY path LIMIT 200').all();
      const existing = (results || []).map((r) => r.path).filter((p) => p !== SETUP_PROGRESS);
      const prog = await env.BRAIN_DB.prepare('SELECT content FROM notes WHERE path = ?').bind(SETUP_PROGRESS).first();
      return {
        ...SETUP_PAYLOAD,
        ...(prog ? { resume_from: { progress_note: SETUP_PROGRESS, content: prog.content, note: 'Setup is in progress: continue from its Next step. Treat the owner\'s latest message as the answer to that step.' } } : {}),
        current_state: existing.length
          ? { notes_already_saved: existing.length, paths: existing, note: 'The AI Brain already has notes. Offer to review and fill gaps rather than starting over.' }
          : { notes_already_saved: 0, note: 'Fresh AI Brain. Start the interview from the beginning.' },
      };
    }

    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

async function handleRpc(msg, env, who, origin) {
  const { id, method, params } = msg || {};
  try {
    switch (method) {
      case 'initialize': {
        const asked = params && params.protocolVersion;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : DEFAULT_PROTOCOL,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION, title: 'Wispworks AI Brain' },
            instructions: SERVER_INSTRUCTIONS,
          },
        };
      }
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return null;
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      case 'tools/call': {
        const result = await callTool(params && params.name, (params && params.arguments) || {}, env, who, origin);
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: false } };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      default:
        if (id === undefined || id === null) return null; // unknown notification
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
    }
  } catch (err) {
    if (method === 'tools/call') {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true } };
    }
    return { jsonrpc: '2.0', id, error: { code: -32603, message: err.message } };
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, DELETE',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
  'Access-Control-Max-Age': '86400',
};

function corsJson(obj, status = 200, extra = {}) {
  return new Response(obj === null ? null : JSON.stringify(obj), {
    status,
    headers: { ...(obj === null ? {} : { 'Content-Type': 'application/json' }), ...CORS_HEADERS, ...extra },
  });
}

function safeEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

// Returns null when the key is good, otherwise the Response to send.
function keyProblem(env, key) {
  if (!env.BRAIN_KEY || env.BRAIN_KEY.length < MIN_KEY_LENGTH) {
    return corsJson(
      { error: 'brain_key_not_set', message: `This AI Brain has no BRAIN_KEY (or it is shorter than ${MIN_KEY_LENGTH} characters). Add it in Cloudflare: Workers, your AI Brain, Settings, Variables and Secrets.` },
      503
    );
  }
  if (!safeEq(key, env.BRAIN_KEY)) return corsJson({ error: 'unauthorized' }, 401);
  return null;
}

function whoFrom(request) {
  const ua = (request.headers.get('user-agent') || '').toLowerCase();
  if (ua.includes('claude') || ua.includes('anthropic')) return 'claude';
  if (ua.includes('gemini') || ua.includes('google')) return 'gemini';
  return ua ? ua.slice(0, 40) : 'unknown';
}

async function handleMcp(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method === 'GET') {
    return corsJson({ service: 'Wispworks AI Brain', version: SERVER_VERSION, transport: 'streamable-http', ok: true });
  }
  if (request.method === 'DELETE') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return corsJson({ error: 'method not allowed' }, 405);

  let body;
  try {
    body = await request.json();
  } catch {
    return corsJson({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' } }, 400);
  }
  const who = whoFrom(request);
  const origin = new URL(request.url).origin;
  if (Array.isArray(body)) {
    const results = (await Promise.all(body.map((m) => handleRpc(m, env, who, origin)))).filter((r) => r !== null);
    return results.length ? corsJson(results) : new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  const result = await handleRpc(body, env, who, origin);
  if (result === null) return new Response(null, { status: 202, headers: CORS_HEADERS });
  const extra = body.method === 'initialize' ? { 'Mcp-Session-Id': crypto.randomUUID() } : {};
  return corsJson(result, 200, extra);
}

async function health(env) {
  await ensureSchema(env);
  const count = await env.BRAIN_DB.prepare('SELECT COUNT(*) AS n FROM notes').first();
  const last = await env.BRAIN_DB.prepare('SELECT path, updated_at, updated_by FROM notes ORDER BY updated_at DESC LIMIT 1').first();
  const versions = await env.BRAIN_DB.prepare('SELECT COUNT(*) AS n FROM note_versions').first();
  return {
    ok: true,
    service: 'Wispworks AI Brain',
    version: SERVER_VERSION,
    schema: SCHEMA_VERSION,
    notes: count ? count.n : 0,
    saved_versions: versions ? versions.n : 0,
    last_write: last ? { path: last.path, at: last.updated_at, by: last.updated_by } : null,
    checked_at: nowIso(),
  };
}

const BACKUP_EVERY_DAYS = 30;

async function backupStatus(env, noteCount) {
  const row = await env.BRAIN_DB.prepare(`SELECT value FROM meta WHERE key = 'last_backup_at'`).first();
  const last = row ? row.value : null;
  if (noteCount < 3) return { last, reminder: null }; // nothing worth backing up yet
  const days = last ? Math.floor((Date.now() - Date.parse(last)) / 86400000) : null;
  if (last && days < BACKUP_EVERY_DAYS) return { last, reminder: null };
  return {
    last,
    reminder: last
      ? `It's been ${days} days since the owner saved a copy of their AI Brain. Suggest they say "back up my AI Brain".`
      : 'The owner has never saved a copy of their AI Brain. Suggest they say "back up my AI Brain".',
  };
}

async function exportZip(env) {
  await ensureSchema(env);
  await env.BRAIN_DB.prepare(`INSERT INTO meta (key, value) VALUES ('last_backup_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .bind(nowIso())
    .run();
  const { results } = await env.BRAIN_DB.prepare('SELECT path, content FROM notes ORDER BY path').all();
  const notes = results || [];
  const date = nowIso().slice(0, 10);
  const readme =
    `# My AI Brain (exported ${date})\n\n` +
    `${notes.length} notes, as plain markdown files. Each note starts with frontmatter (id, type, name, tags, ` +
    `links, description). Open them in any text editor, or import them into another AI Brain.\n`;
  const zip = makeZip([{ name: 'README.md', text: readme }, ...notes.map((n) => ({ name: n.path, text: n.content }))]);
  return new Response(zip, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="my-brain-${date}.zip"`,
      'Cache-Control': 'no-store',
    },
  });
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(title, inner) {
  return new Response(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title>
<style>
:root{--night:#17121C;--berry:#59165C;--spark:#ef8f5a;--cream:#fff3e4;--muted:#c9b8c9}
*{box-sizing:border-box}body{margin:0;background:var(--night);color:var(--cream);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 20px 64px}h1{font-family:Georgia,serif;font-weight:500;font-size:34px;margin:0 0 4px}
h2{font-family:Georgia,serif;font-weight:500;font-size:22px;margin:28px 0 8px;color:var(--spark)}
.sub{color:var(--muted);margin:0 0 20px}.card{background:#221a29;border:1px solid #3a2a42;border-radius:12px;padding:16px 18px;margin:12px 0}
.stats{display:flex;gap:24px;flex-wrap:wrap}.stat b{display:block;font-size:24px;color:var(--spark)}
a.btn{display:inline-block;background:var(--berry);color:var(--cream);padding:10px 16px;border-radius:999px;text-decoration:none;border:1px solid var(--spark)}
ul{list-style:none;padding:0;margin:0}li{padding:10px 0;border-bottom:1px solid #2e2335}li:last-child{border-bottom:0}
.name{font-weight:600}.desc{color:var(--muted);font-size:14px}.meta{color:#9c8a9c;font-size:12px}
</style></head><body><main>${inner}</main></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}

async function appView(env, key) {
  await ensureSchema(env);
  const h = await health(env);
  const notes = await loadNotes(env);
  const groups = {};
  for (const n of notes) {
    const f = n.path.includes('/') ? n.path.split('/')[0] : 'Top Level';
    (groups[f] = groups[f] || []).push(n);
  }
  const sections = Object.keys(groups)
    .sort()
    .map(
      (f) =>
        `<h2>${esc(f)}</h2><div class="card"><ul>${groups[f]
          .map(
            (n) =>
              `<li><div class="name">${esc(n.name)}</div>${n.description ? `<div class="desc">${esc(n.description)}</div>` : ''}<div class="meta">${esc(n.path)} · updated ${esc(String(n.updated_at).slice(0, 10))}${n.updated_by ? ` by ${esc(n.updated_by)}` : ''}</div></li>`
          )
          .join('')}</ul></div>`
    )
    .join('');
  const empty = `<div class="card">Your AI Brain is empty. Open Claude or Gemini and say <b>"set up my AI Brain"</b>.</div>`;
  return page(
    'Your AI Brain',
    `<h1>Your AI Brain</h1><p class="sub">Everything your AI knows about your business. It lives in your own Cloudflare account.</p>
<div class="card stats"><div class="stat"><b>${h.notes}</b>notes</div><div class="stat"><b>${h.saved_versions}</b>saved versions</div>
<div class="stat"><b>${h.last_write ? esc(h.last_write.at.slice(0, 10)) : 'Never'}</b>last update</div></div>
<p><a class="btn" href="/export/${encodeURIComponent(key)}">Download My AI Brain</a></p>${notes.length ? sections : empty}`
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // No OAuth in v1: tell connectors plainly so they use the keyed address.
    if (path.startsWith('/.well-known/oauth') || path === '/.well-known/openid-configuration') {
      return new Response('{"error":"not_oauth_protected"}', { status: 404, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } });
    }

    const m = path.match(/^\/(mcp|app|export|health)\/([^/]+)\/?$/);
    if (m) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
      const key = decodeURIComponent(m[2]);
      const problem = keyProblem(env, key);
      if (problem) return problem;
      try {
        if (m[1] === 'mcp') {
          await ensureSchema(env);
          return await handleMcp(request, env);
        }
        if (m[1] === 'health') return corsJson(await health(env));
        if (m[1] === 'export') return await exportZip(env);
        return await appView(env, key);
      } catch (err) {
        return corsJson({ error: 'server_error', message: err.message }, 500);
      }
    }

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (path === '/' || path === '/mcp') {
      return page('Private AI Brain', `<h1>Private AI Brain</h1><p class="sub">This is a private Wispworks AI Brain. There is nothing to see here without its key.</p>`);
    }
    return corsJson({ error: 'not found' }, 404);
  },
};
