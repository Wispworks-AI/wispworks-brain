// End-to-end smoke test for a Wispworks Brain.
// Usage: node scripts/smoke.mjs <base-url> [brain-key]
//   brain key falls back to the BRAIN_KEY env var.
// Writes test notes under notes/smoke-*.md and offer/smoke-*.md, then deletes them.

const base = (process.argv[2] || 'http://127.0.0.1:8787').replace(/\/$/, '');
const key = process.argv[3] || process.env.BRAIN_KEY;
if (!key) {
  console.error('Need a brain key: node scripts/smoke.mjs <base-url> <key>  (or set BRAIN_KEY)');
  process.exit(2);
}
const mcp = `${base}/mcp/${encodeURIComponent(key)}`;
let rpcId = 0;
let failures = 0;

async function rpc(method, params) {
  const res = await fetch(mcp, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Claude-Smoke-Test' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  return res.json();
}
async function tool(name, args = {}) {
  const r = await rpc('tools/call', { name, arguments: args });
  const text = r.result && r.result.content && r.result.content[0] && r.result.content[0].text;
  return { isError: r.result ? r.result.isError : true, text, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) failures++;
}

const stamp = Date.now();
const profilePath = `notes/smoke-profile-${stamp}.md`;
const offerPath = `offer/smoke-offer-${stamp}.md`;

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
check('initialize', init.result && init.result.serverInfo && init.result.serverInfo.name === 'wispworks-brain', init.result && init.result.protocolVersion);
check('initialize has instructions', !!(init.result && init.result.instructions));

const list = await rpc('tools/list', {});
const names = (list.result && list.result.tools || []).map((t) => t.name);
check('tools/list has 9 tools', names.length === 9 && names.includes('backup_brain'), names.join(','));

const setup = await tool('start_setup');
check('start_setup returns interview', !setup.isError && setup.data && setup.data.instructions && setup.data.starter_structure.length >= 8);

await tool('get_profile'); // just must not error
check('get_profile runs', true);

const w1 = await tool('write_note', {
  path: profilePath,
  content: `---\nid: smoke-profile-${stamp}\ntype: profile\nname: Smoke Test Bakery\ntags: [smoke, bakery]\nlinks: []\ndescription: Test business profile.\n---\nWe bake sourdough in Austin.`,
});
check('write profile note', !w1.isError && w1.data.action === 'created', w1.text && w1.text.slice(0, 80));

const w2 = await tool('write_note', {
  path: offerPath,
  content: `---\nid: smoke-offer-${stamp}\ntype: offer\nname: Sourdough Class\ntags: [smoke, class]\nlinks: [smoke-profile-${stamp}]\ndescription: Weekend bread class.\n---\n$120 per person. See [[Smoke Test Bakery]].`,
});
check('write offer note with link', !w2.isError && w2.data.action === 'created');

const s = await tool('search_notes', { q: 'sourdough' });
check('search finds both notes', !s.isError && s.data.notes.filter((n) => n.path.includes(String(stamp))).length === 2, `count ${s.data && s.data.count}`);

const r = await tool('read_note', { path: profilePath });
check('read_note shows backlink from offer', !r.isError && r.data.backlinks.some((b) => b.path === offerPath));
check('read_note records writer', r.data && r.data.updated_by === 'claude', r.data && r.data.updated_by);

// backup reminders (needs 3+ notes)
const notePath3 = `notes/smoke-third-${stamp}.md`;
await tool('write_note', { path: notePath3, content: `---\nid: smoke-third-${stamp}\ntype: note\nname: Third\ntags: [smoke]\n---\nThird note.` });
const p1 = await tool('get_profile');
const freshBrain = !p1.data.last_backup_at;
check('get_profile nudges a backup when none is recent', !freshBrain || /back up my (AI )?brain/i.test(p1.data.backup_reminder || ''), p1.data.backup_reminder || 'recent backup exists');
const bk = await tool('backup_brain');
check('backup_brain returns a download link', !bk.isError && /\/export\//.test(bk.data.download_link || ''), bk.data && bk.data.notes + ' notes');
const zipRes0 = await fetch(bk.data.download_link);
check('backup link downloads a zip', zipRes0.ok && (await zipRes0.arrayBuffer()).byteLength > 100);
const p2 = await tool('get_profile');
check('reminder clears after a backup', !p2.data.backup_reminder && !!p2.data.last_backup_at, p2.data.last_backup_at);
await tool('delete_note', { path: notePath3 });

const bad = await tool('write_note', { path: offerPath, content: `---\ntype: offer\n---\nCard 4111 1111 1111 1111` });
check('sensitive content refused', bad.isError && /payment card/.test(bad.text || ''));

const w3 = await tool('write_note', {
  path: offerPath,
  content: `---\nid: smoke-offer-${stamp}\ntype: offer\nname: Sourdough Class\ntags: [smoke, class]\nlinks: [smoke-profile-${stamp}]\ndescription: Weekend bread class.\n---\n$150 per person now.`,
});
check('update note', !w3.isError && w3.data.action === 'updated');

const h1 = await tool('note_history', { path: offerPath });
check('history keeps prior version', !h1.isError && h1.data.versions.length >= 1 && /\$120/.test(h1.data.versions[0].preview));
const vid = h1.data && h1.data.versions[0] && h1.data.versions[0].version_id;
const h2 = await tool('note_history', { path: offerPath, version_id: vid });
check('fetch full version', !h2.isError && /\$120/.test(h2.data.content));

const badPath = await tool('write_note', { path: '../escape.md', content: 'x' });
check('bad path refused', badPath.isError);

// personal/ opens only when business-profile.md says scope: business-and-personal.
const hubBefore = await tool('read_note', { path: 'business-profile.md' });
const hubOriginal = !hubBefore.isError && hubBefore.data ? hubBefore.data.content : null;
const personalPath = `personal/smoke-${stamp}.md`;
const personalNote = `---\nid: smoke-personal-${stamp}\ntype: personal\nname: Smoke personal\ntags: [smoke]\n---\nPersonal smoke note.`;
await tool('write_note', { path: 'business-profile.md', content: `---\nid: business-profile\ntype: profile\nname: Smoke hub\nscope: business\n---\nSmoke hub.` });
const pBlocked = await tool('write_note', { path: personalPath, content: personalNote });
check('personal/ refused when scope is business', pBlocked.isError && /business only/.test(pBlocked.text || ''));
await tool('write_note', { path: 'business-profile.md', content: `---\nid: business-profile\ntype: profile\nname: Smoke hub\nscope: business-and-personal\n---\nSmoke hub.` });
const pOk = await tool('write_note', { path: personalPath, content: personalNote });
check('personal/ allowed when scope is business-and-personal', !pOk.isError, pOk.text && pOk.text.slice(0, 80));
const gp = await tool('get_profile');
check('get_profile reports scope', !gp.isError && gp.data.scope === 'business-and-personal' && !!gp.data.personal_rule);
await tool('delete_note', { path: personalPath });
if (hubOriginal) await tool('write_note', { path: 'business-profile.md', content: hubOriginal, confirm_sensitive: true });
else await tool('delete_note', { path: 'business-profile.md' });

// AI Ground Rules note: get_profile hands it to the connected AI with an instruction to follow it.
const rulesBefore = await tool('read_note', { path: 'ai-ground-rules.md' });
const rulesOriginal = !rulesBefore.isError && rulesBefore.data ? rulesBefore.data.content : null;
await tool('write_note', { path: 'ai-ground-rules.md', content: `---\nid: ai-ground-rules\ntype: ground-rules\nname: AI Ground Rules\ntags: [ai-personality, smoke]\n---\nYour name is Smokey. Never invent facts.` });
const gr = await tool('get_profile');
check('get_profile returns the AI Ground Rules note', !gr.isError && gr.data.ground_rules && /Smokey/.test(gr.data.ground_rules.content) && /Follow them/.test(gr.data.ground_rules.instruction));
if (rulesOriginal) await tool('write_note', { path: 'ai-ground-rules.md', content: rulesOriginal, confirm_sensitive: true });
else await tool('delete_note', { path: 'ai-ground-rules.md' });

const tags = await tool('list_tags');
check('list_tags includes smoke', !tags.isError && tags.data.tags.some((t) => t.tag === 'smoke'));

const d1 = await tool('delete_note', { path: offerPath });
const d2 = await tool('delete_note', { path: profilePath });
check('delete notes', !d1.isError && !d2.isError);
const h3 = await tool('note_history', { path: offerPath });
check('deleted note kept in history', !h3.isError && h3.data.versions[0].action === 'deleted');

const health = await (await fetch(`${base}/health/${encodeURIComponent(key)}`)).json();
check('health endpoint', health.ok === true, `notes ${health.notes}`);

const zipRes = await fetch(`${base}/export/${encodeURIComponent(key)}`);
const zipBuf = new Uint8Array(await zipRes.arrayBuffer());
check('export is a zip', zipRes.ok && zipBuf[0] === 0x50 && zipBuf[1] === 0x4b, `${zipBuf.length} bytes`);

const appRes = await fetch(`${base}/app/${encodeURIComponent(key)}`);
check('app view renders', appRes.ok && /Your AI Brain/.test(await appRes.text()));

const wrong = await fetch(`${base}/mcp/not-the-right-key-not-the-right-key`, { method: 'POST', body: '{}' });
check('wrong key rejected', wrong.status === 401);

const oauth = await fetch(`${base}/.well-known/oauth-authorization-server`);
check('no OAuth advertised', oauth.status === 404);

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
