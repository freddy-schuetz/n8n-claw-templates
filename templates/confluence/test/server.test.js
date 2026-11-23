'use strict';
// Tests fuer Confluence 1.10.0 (16.11.2026), Server-Knoten: neue Felder type und query
// (list_spaces) und part (get_page) mit Vorgabe '' (dann kein Pflichtfeld), page_id von get_page
// nimmt Adressen und Kurzlinks, optionale Felder der drei Schreibwerkzeuge ohne Pflicht (WZ21).
// Jeder Wert braucht einen Schema-Eintrag (toolWorkflow verwirft sonst das Feld), kein Apostroph
// in einem $fromAI-Text (sonst startet der MCP-Server nicht). Die uebrigen zehn Werkzeugknoten
// bleiben byteweise wie im Stand 9f6cadf.
// Aufruf: node templates/confluence/test/server.test.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { WF, laeufer, assert, STRICHE } = require('./eingabe');

const HIER = path.join(__dirname, '..');
const REPO = path.join(HIER, '..', '..');
const ROH = fs.readFileSync(path.join(HIER, 'workflow.json'), 'utf8');
const MAN = JSON.parse(fs.readFileSync(path.join(HIER, 'manifest.json'), 'utf8'));
const IDX = JSON.parse(fs.readFileSync(path.join(REPO, 'templates', 'index.json'), 'utf8'));
const README = fs.readFileSync(path.join(REPO, 'README.md'), 'utf8');
const TOOL = '@n8n/n8n-nodes-langchain.toolWorkflow';
const WERKZEUGE = WF.server.nodes.filter(n => n.type === TOOL);
const knoten = name => WF.server.nodes.find(n => n.name === name);
const GEAENDERT = ['list_spaces', 'get_page', 'delete_page', 'append_to_page', 'replace_in_page', 'update_page'];
const A10 = {
  append_to_page: ['cells', 'html', 'location', 'change_note', 'expected_version', 'content_type'],
  replace_in_page: ['all', 'expected_version', 'change_note', 'allow_format_loss', 'allow_shrink', 'content_type'],
  update_page: ['title', 'body', 'content', 'expected_version', 'change_note', 'content_type', 'allow_shrink', 'allow_format_loss'],
};
const PFLICHT = { append_to_page: ['page_id'], replace_in_page: ['page_id', 'find', 'replace'], update_page: ['page_id'] };

// ={{ $fromAI('name', 'Text' oder "Text", 'string'[, '']) }} -> Liste der Argumente oder null
function fromAI(ausdruck) {
  const m = String(ausdruck).match(/^=\{\{ \$fromAI\((.*)\) \}\}$/);
  if (!m) return null;
  const args = [];
  let s = m[1].trim();
  while (s.length) {
    const q = s[0];
    if (q !== "'" && q !== '"') return null;
    const e = s.indexOf(q, 1);
    if (e < 0) return null;
    args.push(s.slice(1, e));
    s = s.slice(e + 1).trim();
    if (s.startsWith(',')) s = s.slice(1).trim();
    else if (s.length) return null;
  }
  return args;
}
const felder = name => knoten(name).parameters.workflowInputs.value;
const mitVorgabe = name => Object.entries(felder(name)).filter(([k, v]) => k !== 'action' && fromAI(v) && fromAI(v).length === 4).map(([k]) => k);

// Den Stand 9f6cadf liest der Test aus diesem Repo; eine Kopie ausserhalb (Gegenprobe) nennt das
// Repo ueber CONFLUENCE_TEST_GIT.
let alt = null, altGrund = '';
try {
  alt = JSON.parse(execFileSync('git', ['-C', process.env.CONFLUENCE_TEST_GIT || REPO, 'show', '9f6cadf:templates/confluence/workflow.json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
} catch (e) { altGrund = 'git show 9f6cadf nicht moeglich'; }

const { test, start } = laeufer();

test('1. jeder Wert hat einen Schema-Eintrag mit gleicher id und umgekehrt', async () => {
  assert(WERKZEUGE.length === 16, 'Werkzeugknoten: ' + WERKZEUGE.length);
  for (const n of WERKZEUGE) {
    const wi = n.parameters.workflowInputs;
    const v = Object.keys(wi.value).sort(), s = wi.schema.map(x => x.id).sort();
    assert(JSON.stringify(v) === JSON.stringify(s), n.name + ': value ' + v.join(',') + ' / schema ' + s.join(','));
    for (const x of wi.schema) assert(x.displayName === x.id && x.type === 'string', n.name + '.' + x.id + ': Schema-Eintrag');
  }
});

test('2. list_spaces hat type und query, get_page hat part, alle mit Vorgabe; page_id bleibt Pflicht', async () => {
  for (const [name, f] of [['list_spaces', 'type'], ['list_spaces', 'query'], ['get_page', 'part']]) {
    const a = fromAI(felder(name)[f]);
    assert(a && a.length === 4 && a[0] === f && a[2] === 'string' && a[3] === '' && a[1].startsWith('Optional: '), name + '.' + f + ': ' + felder(name)[f]);
    assert(knoten(name).parameters.workflowInputs.schema.find(x => x.id === f).required === false, name + '.' + f + ' im Schema Pflicht');
  }
  const p = fromAI(felder('get_page').page_id);
  assert(p && p.length === 3 && p[1].includes('/wiki/x/'), 'get_page.page_id: ' + felder('get_page').page_id);
  assert(/short link with \/wiki\/x\//.test(knoten('get_page').parameters.description) && /part 2, 3 or last/.test(knoten('get_page').parameters.description), 'get_page-Beschreibung');
  assert(/Default: team spaces only/.test(knoten('list_spaces').parameters.description), 'list_spaces-Beschreibung');
  assert(/switched off per installation/.test(knoten('delete_page').parameters.description), 'delete_page-Beschreibung');
  assert(JSON.stringify(Object.keys(felder('list_spaces'))) === JSON.stringify(['action', 'type', 'query']), 'list_spaces-Felder');
});

test('3. A10: genau die optionalen Felder der drei Schreibwerkzeuge haben die Vorgabe, Pflichtfelder nicht', async () => {
  for (const [name, liste] of Object.entries(A10)) {
    assert(JSON.stringify(mitVorgabe(name).sort()) === JSON.stringify(liste.slice().sort()), name + ': ' + mitVorgabe(name).join(','));
    for (const f of PFLICHT[name]) assert(fromAI(felder(name)[f]).length === 3, name + '.' + f + ' hat eine Vorgabe');
    // Strukturtest (Gegenpruefung WZ21): Text beginnt mit Optional oder enthaelt Leave empty -> Vorgabe
    for (const [k, v] of Object.entries(felder(name))) {
      const a = fromAI(v);
      if (a && (/^Optional/.test(a[1]) || /Leave empty/.test(a[1]))) assert(a.length === 4, name + '.' + k + ': optional ohne Vorgabe');
    }
  }
});

test('4. jeder $fromAI-Text: lesbar, gerade Zahl einfacher Anfuehrungszeichen, Typ string, Vorgabe nur leer', async () => {
  let n = 0;
  for (const k of WERKZEUGE) {
    for (const [f, v] of Object.entries(k.parameters.workflowInputs.value)) {
      if (f === 'action') { assert(v === k.name, k.name + ': action ' + v); continue; }
      n++;
      assert((v.match(/'/g) || []).length % 2 === 0, k.name + '.' + f + ': ungerade Zahl einfacher Anfuehrungszeichen');
      const a = fromAI(v);
      assert(a && (a.length === 3 || a.length === 4) && a[0] === f && a[2] === 'string', k.name + '.' + f + ': ' + v);
      if (a.length === 4) assert(a[3] === '', k.name + '.' + f + ': Vorgabe ' + a[3]);
      assert(!a[1].includes("'"), k.name + '.' + f + ': Apostroph im Text');
    }
  }
  assert(n > 50, 'zu wenige Felder geprueft: ' + n);
});

test('5. kein Gedankenstrich in neuen Texten, kein U+FFFD und kein Steuerzeichen in den Dateien', async () => {
  const neu = [knoten('list_spaces').parameters.description, knoten('get_page').parameters.description, knoten('delete_page').parameters.description,
    felder('list_spaces').type, felder('list_spaces').query, felder('get_page').part, felder('get_page').page_id];
  for (const t of neu) assert(!STRICHE.test(t), 'Strich: ' + t);
  for (const [name, text] of [['workflow.json', ROH], ['manifest.json', fs.readFileSync(path.join(HIER, 'manifest.json'), 'utf8')]]) {
    assert(!text.includes(String.fromCharCode(0xFFFD)), name + ': U+FFFD');
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 127) throw new Error(name + ': Steuerzeichen an Stelle ' + i);
    }
  }
  // Backslash-u-Folgen im Code: nur die drei vorhandenen fuer das geschuetzte Leerzeichen (replace_in_page)
  const code = WF.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
  const bu = String.fromCharCode(92) + 'u';
  assert(code.split(bu).length - 1 === 3 && code.split(bu + '00a0').length - 1 === 3, 'neue Backslash-u-Folge im Code');
});

test('6. Verdrahtung, Namen und Versionen: 16 Werkzeuge am Trigger, Manifest und Katalog gleich', async () => {
  assert(WF.server.nodes.length === 17, 'Knoten: ' + WF.server.nodes.length);
  const trig = WF.server.nodes.find(n => n.type === '@n8n/n8n-nodes-langchain.mcpTrigger');
  assert(trig && trig.parameters.path === 'confluence', 'Trigger');
  for (const n of WERKZEUGE) {
    assert(n.typeVersion === 2.2, n.name + ': typeVersion ' + n.typeVersion);
    assert(n.parameters.workflowId.value === 'REPLACE_SUB_WORKFLOW_ID', n.name + ': workflowId');
    assert(n.parameters.name === n.name, n.name + ': Werkzeugname');
    const c = WF.server.connections[n.name];
    assert(c && c.ai_tool && c.ai_tool[0][0].node === trig.name && c.ai_tool[0][0].type === 'ai_tool', n.name + ': Verbindung');
  }
  assert(Object.keys(WF.server.connections).length === 16, 'Verbindungen: ' + Object.keys(WF.server.connections).length);
  const namenM = MAN.tools.map(t => t.name).sort(), namenS = WERKZEUGE.map(n => n.name).sort();
  assert(JSON.stringify(namenM) === JSON.stringify(namenS), 'Manifest-Werkzeuge: ' + namenM.join(','));
  const e = IDX.templates.find(t => t.id === 'confluence');
  assert(MAN.version === '1.10.1' && e.version === MAN.version, 'Version: Manifest ' + MAN.version + ', Katalog ' + e.version);
  assert(/\(16 tools\)/.test(MAN.description) && e.description === MAN.description, 'Beschreibung im Katalog');
  assert(README.includes('Confluence wiki (16 tools)') && !README.includes('Confluence wiki (15 tools)'), 'README');
  for (const name of ['list_spaces', 'get_page']) assert(MAN.tools.find(t => t.name === name).description === knoten(name).parameters.description, 'Manifest ' + name);
  assert(!MAN.credentials_required.some(c => c.key === 'schreibregeln'), 'schreibregeln darf kein Pflicht-Zugang sein');
  // Sub: weiter zwei Knoten, Trigger 1.1 mit passthrough, Code 2
  assert(WF.sub.nodes.length === 2, 'Sub-Knoten');
  const t = WF.sub.nodes.find(n => n.type === 'n8n-nodes-base.executeWorkflowTrigger');
  assert(t && t.typeVersion === 1.1 && t.parameters.inputSource === 'passthrough', 'Sub-Trigger');
  assert(WF.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').typeVersion === 2, 'Code-Knoten');
});

test('7. gegen 9f6cadf: zehn Werkzeugknoten, Trigger, Kanten, Einstellungen byteweise gleich; nur erlaubte Aenderungen', async () => {
  if (!alt) { console.log('     uebersprungen: ' + altGrund); return; }
  const a = name => alt.server.nodes.find(n => n.name === name);
  for (const n of alt.server.nodes) {
    if (GEAENDERT.includes(n.name)) continue;
    assert(JSON.stringify(knoten(n.name)) === JSON.stringify(n), n.name + ' weicht vom Stand 9f6cadf ab');
  }
  assert(JSON.stringify(WF.server.connections) === JSON.stringify(alt.server.connections), 'Kanten');
  assert(JSON.stringify(WF.server.settings) === JSON.stringify(alt.server.settings) && WF.server.name === alt.server.name, 'Einstellungen');
  assert(JSON.stringify(WF.sub.connections) === JSON.stringify(alt.sub.connections) && JSON.stringify(WF.sub.settings) === JSON.stringify(alt.sub.settings), 'Sub');
  for (const name of GEAENDERT) {
    const jetzt = knoten(name), vorher = a(name);
    for (const k of ['id', 'name', 'type', 'typeVersion', 'position']) assert(JSON.stringify(jetzt[k]) === JSON.stringify(vorher[k]), name + '.' + k);
    assert(JSON.stringify(jetzt.parameters.workflowId) === JSON.stringify(vorher.parameters.workflowId), name + '.workflowId');
    const wj = jetzt.parameters.workflowInputs, wv = vorher.parameters.workflowInputs;
    for (const k of Object.keys(wv)) if (k !== 'value' && k !== 'schema') assert(JSON.stringify(wj[k]) === JSON.stringify(wv[k]), name + '.workflowInputs.' + k);
    // bestehende Schema-Eintraege bleiben, neue kommen nur hinten dazu
    assert(JSON.stringify(wj.schema.slice(0, wv.schema.length)) === JSON.stringify(wv.schema), name + ': Schema geaendert');
  }
  for (const name of Object.keys(A10)) {
    const jetzt = knoten(name).parameters, vorher = a(name).parameters;
    assert(jetzt.description === vorher.description, name + ': Beschreibung');
    assert(JSON.stringify(jetzt.workflowInputs.schema) === JSON.stringify(vorher.workflowInputs.schema), name + ': Schema');
    const zurueck = {};
    for (const [k, v] of Object.entries(jetzt.workflowInputs.value)) zurueck[k] = v.replace(", 'string', '') }}", ", 'string') }}");
    assert(JSON.stringify(zurueck) === JSON.stringify(vorher.workflowInputs.value), name + ': mehr als das vierte Argument geaendert');
  }
  const ls = knoten('list_spaces').parameters, lsv = a('list_spaces').parameters;
  assert(JSON.stringify(Object.assign({}, ls.workflowInputs.value, { type: undefined, query: undefined })) === JSON.stringify(Object.assign({}, lsv.workflowInputs.value, { type: undefined, query: undefined })), 'list_spaces: Werte');
  assert(ls.workflowInputs.schema.length === lsv.workflowInputs.schema.length + 2, 'list_spaces: Schema');
  const gp = knoten('get_page').parameters, gpv = a('get_page').parameters;
  assert(gp.description.startsWith(gpv.description + ' '), 'get_page: alte Beschreibung bleibt vorn');
  for (const k of Object.keys(gpv.workflowInputs.value)) if (k !== 'page_id') assert(gp.workflowInputs.value[k] === gpv.workflowInputs.value[k], 'get_page.' + k);
  assert(Object.keys(gp.workflowInputs.value).length === Object.keys(gpv.workflowInputs.value).length + 1 && gp.workflowInputs.schema.length === gpv.workflowInputs.schema.length + 1, 'get_page: nur part neu');
  const dp = knoten('delete_page').parameters, dpv = a('delete_page').parameters;
  assert(dp.description.startsWith(dpv.description + ' ') && JSON.stringify(dp.workflowInputs) === JSON.stringify(dpv.workflowInputs), 'delete_page: nur die Beschreibung');
});

start();
