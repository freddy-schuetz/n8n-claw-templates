'use strict';
// Tests fuer HubSpot 2.0.0 (28.11.2026), Server-Knoten und Katalog: jedes Feld mit Schema-Eintrag (toolWorkflow verwirft
// sonst das Feld), kein Apostroph in einem $fromAI-Text (sonst startet der MCP-Server nicht), keine gesperrten $fromAI-
// Schluessel (caller ist seit n8n 2.35.4 gesperrt; Kennungen hiessen callerid), optionale Felder mit der Vorgabe '',
// Pflichtfelder ohne. Gegen 1.0.0 (d0f1f9a): Namen, Kennungen, Positionen, Kanten und alle alten Felder bleiben.
// Aufruf: node templates/hubspot/test/server.test.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { WF, CODE, laeufer, assert, STRICHE, OPERATOREN } = require('./attrappe');

const HIER = path.join(__dirname, '..');
const REPO = path.join(HIER, '..', '..');
const ROH = fs.readFileSync(path.join(HIER, 'workflow.json'), 'utf8');
const MAN_ROH = fs.readFileSync(path.join(HIER, 'manifest.json'), 'utf8');
const MAN = JSON.parse(MAN_ROH);
const IDX = JSON.parse(fs.readFileSync(path.join(REPO, 'templates', 'index.json'), 'utf8'));
const README = fs.readFileSync(path.join(REPO, 'README.md'), 'utf8');
const TOOL = '@n8n/n8n-nodes-langchain.toolWorkflow';
const WERKZEUGE = WF.server.nodes.filter(n => n.type === TOOL);
const knoten = name => WF.server.nodes.find(n => n.name === name);
const GESPERRT = new Set(['__proto__', 'prototype', 'constructor', 'caller', 'callee', 'arguments', 'mainModule', 'binding']);

// ={{ $fromAI('name', 'Text', 'string'[, '']) }} -> Liste der Argumente oder null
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

let alt = null, altGrund = '';
try {
  alt = JSON.parse(execFileSync('git', ['-C', process.env.HUBSPOT_TEST_GIT || REPO, 'show', 'd0f1f9a:templates/hubspot/workflow.json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
} catch (e) { altGrund = 'git show d0f1f9a nicht moeglich'; }

const { test, start } = laeufer();

test('1. 31 Werkzeuge (seit 2.2.0); jeder Wert hat einen Schema-Eintrag mit gleicher id und umgekehrt, alle vom Typ string', async () => {
  assert(WERKZEUGE.length === 31, 'Werkzeugknoten: ' + WERKZEUGE.length);
  for (const n of WERKZEUGE) {
    const wi = n.parameters.workflowInputs;
    const v = Object.keys(wi.value).sort(), s = wi.schema.map(x => x.id).sort();
    assert(JSON.stringify(v) === JSON.stringify(s), n.name + ': value ' + v.join(',') + ' / schema ' + s.join(','));
    for (const x of wi.schema) assert(x.displayName === x.id && x.type === 'string', n.name + '.' + x.id + ': Schema-Eintrag');
    assert(wi.mappingMode === 'defineBelow' && wi.attemptToConvertTypes === true && wi.convertFieldsToString === true, n.name + ': workflowInputs-Schalter');
  }
});

test('2. jeder $fromAI-Text: kein Apostroph, Typ string, Schluessel gleich dem Feld, nicht gesperrt, kein caller', async () => {
  let n = 0;
  for (const k of WERKZEUGE) {
    for (const [f, v] of Object.entries(k.parameters.workflowInputs.value)) {
      if (f === 'action') { assert(v === k.name, k.name + ': action ' + v); continue; }
      n++;
      const a = fromAI(v);
      assert(a && (a.length === 3 || a.length === 4) && a[0] === f && a[2] === 'string', k.name + '.' + f + ': ' + v);
      assert(!a[1].includes("'") && !a[1].includes('"'), k.name + '.' + f + ': Anfuehrungszeichen im Text');
      assert((v.match(/'/g) || []).length % 2 === 0, k.name + '.' + f + ': ungerade Zahl einfacher Anfuehrungszeichen');
      assert(!GESPERRT.has(f) && /^[a-z0-9_]{1,64}$/.test(f), k.name + '.' + f + ': Schluessel gesperrt oder ungueltig');
    }
    const felder = Object.keys(k.parameters.workflowInputs.value);
    assert(!felder.includes('caller') && !felder.includes('caller_id'), k.name + ': Kennungsfeld heisst callerid, nie caller');
  }
  assert(n > 150, 'zu wenige Felder geprueft: ' + n);
  assert(!/\$fromAI\(\s*['"]caller['"]/.test(ROH), 'caller als $fromAI-Schluessel');
});

test('3. optionale Felder: Text beginnt mit Optional:, Vorgabe leer, Schema nicht Pflicht; Pflichtfelder ohne Vorgabe', async () => {
  for (const k of WERKZEUGE) {
    const wi = k.parameters.workflowInputs;
    for (const s of wi.schema) {
      if (s.id === 'action') { assert(s.required === true, k.name + '.action'); continue; }
      const a = fromAI(wi.value[s.id]);
      if (s.required) assert(a.length === 3 && !a[1].startsWith('Optional'), k.name + '.' + s.id + ': Pflicht mit Vorgabe oder Optional');
      else assert(a.length === 4 && a[3] === '' && a[1].startsWith('Optional: '), k.name + '.' + s.id + ': optional ohne Vorgabe');
      assert(s.description === a[1], k.name + '.' + s.id + ': Schema-Beschreibung gleich dem $fromAI-Text');
    }
  }
  const pflicht = name => knoten(name).parameters.workflowInputs.schema.filter(s => s.required && s.id !== 'action').map(s => s.id).join(',');
  assert(pflicht('search_contacts') === '' && pflicht('get_deal') === 'deal_id' && pflicht('delete_deal') === 'deal_id'
    && pflicht('associate_objects') === 'from_type,from_id,to_type,to_id' && pflicht('list_associations') === 'from_type,from_id,to_type', 'Pflichtfelder');
});

test('4. Suchwerkzeuge: dieselben Felder, operator nennt alle 13, Ausweichname value steht im Schema', async () => {
  for (const name of ['search_contacts', 'search_companies', 'search_deals', 'search_tickets']) {
    const v = Object.keys(knoten(name).parameters.workflowInputs.value);
    assert(JSON.stringify(v) === JSON.stringify(['action', 'query', 'value', 'property', 'operator', 'high_value', 'sort', 'limit', 'after']), name + ': ' + v.join(','));
    const op = fromAI(knoten(name).parameters.workflowInputs.value.operator)[1];
    for (const o of OPERATOREN) assert(new RegExp('(^|[^A-Z_])' + o + '([^A-Z_]|$)').test(op), name + ': operator ohne ' + o);
    assert(/all 13 HubSpot operators/.test(knoten(name).parameters.description), name + ': Beschreibung');
  }
  assert(Object.keys(knoten('delete_contact').parameters.workflowInputs.value).includes('confirm'), 'delete_contact ohne confirm');
  for (const name of ['delete_contact', 'delete_company', 'delete_deal', 'delete_ticket']) assert(/Only with confirm=ja/.test(knoten(name).parameters.description), name);
});

test('5. Verdrahtung: Trigger hubspot, 31 Werkzeuge am Trigger, typeVersion 2.2, REPLACE_SUB_WORKFLOW_ID, Sub mit zwei Knoten', async () => {
  assert(WF.server.nodes.length === 32, 'Knoten: ' + WF.server.nodes.length);
  const trig = WF.server.nodes.find(n => n.type === '@n8n/n8n-nodes-langchain.mcpTrigger');
  assert(trig && trig.typeVersion === 2 && trig.parameters.path === 'hubspot', 'Trigger');
  for (const n of WERKZEUGE) {
    assert(n.typeVersion === 2.2 && n.parameters.name === n.name, n.name + ': Version oder Name');
    assert(n.parameters.workflowId.value === 'REPLACE_SUB_WORKFLOW_ID' && n.parameters.workflowId.mode === 'id', n.name + ': workflowId');
    const c = WF.server.connections[n.name];
    assert(c && c.ai_tool && c.ai_tool[0][0].node === trig.name && c.ai_tool[0][0].type === 'ai_tool', n.name + ': Verbindung');
  }
  assert(Object.keys(WF.server.connections).length === 31, 'Verbindungen');
  assert(WF.sub.nodes.length === 2, 'Sub-Knoten');
  const t = WF.sub.nodes.find(n => n.type === 'n8n-nodes-base.executeWorkflowTrigger');
  assert(t && t.typeVersion === 1.1 && t.parameters.inputSource === 'passthrough', 'Sub-Trigger');
  assert(WF.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').typeVersion === 2, 'Code-Knoten');
  assert(WF.sub.settings.callerPolicy === 'workflowsFromSameOwner' && WF.sub.settings.executionOrder === 'v1', 'Sub-Einstellungen');
  assert(WF.sub.name === 'MCP Sub: HubSpot CRM' && WF.server.name === 'MCP: HubSpot CRM', 'Namen');
});

test('6. Manifest, Katalog und README: 2.2.0, 31 Werkzeuge, gleiche Namen und Beschreibungen, Zugang hubspot_pat', async () => {
  assert(MAN.id === 'hubspot' && MAN.version === '2.2.0' && MAN.updated === '2026-12-08', 'Manifest-Kopf');
  const namenM = MAN.tools.map(t => t.name), namenS = WERKZEUGE.map(n => n.name);
  assert(JSON.stringify(namenM) === JSON.stringify(namenS), 'Manifest-Werkzeuge in derselben Reihenfolge');
  for (const t of MAN.tools) assert(t.description === knoten(t.name).parameters.description, 'Manifest-Beschreibung ' + t.name);
  assert(MAN.credentials_required.length === 1 && MAN.credentials_required[0].key === 'hubspot_pat', 'Zugang');
  assert(/Service key/i.test(MAN.credentials_required[0].hint) && /private app token/i.test(MAN.credentials_required[0].hint) && /Bearer/.test(MAN.credentials_required[0].hint), 'Hinweis zum Zugang');
  for (const s of ['crm.objects.contacts.read', 'crm.objects.companies.read', 'crm.objects.deals.read', 'crm.objects.owners.read']) assert(MAN.credentials_required[0].hint.includes(s), 'Scope fehlt im Hinweis: ' + s);
  assert(MAN.notes.some(n => /hubspot_modus/.test(n) && /lesen/.test(n)), 'Notiz Lesemodus');
  assert(MAN.notes.some(n => /2027-03/.test(n) && /v4/.test(n)), 'Notiz v4 bis 2027-03');
  assert(/\(31 tools\)/.test(MAN.description) && /segments/.test(MAN.description), 'Beschreibung');
  const e = IDX.templates.filter(t => t.id === 'hubspot');
  assert(e.length === 1 && e[0].version === '2.2.0' && e[0].description === MAN.description, 'Katalogeintrag');
  assert(MAN.notes.some(n => /hs_pinned_engagement_id/.test(n) && /batch\/read/.test(n)), 'Notiz angepinnte Notizen');
  assert(MAN.notes.some(n => /crm\.lists\.read/.test(n) && /get_record_segments/.test(n)) && MAN.credentials_required[0].hint.includes('crm.lists.read'), 'Notiz und Hinweis Segmente');
  assert(JSON.stringify(e[0].credentials_required) === JSON.stringify([{ key: 'hubspot_pat', label: MAN.credentials_required[0].label }]), 'Katalog-Zugang');
  const zeilen = README.split(/\r?\n/).filter(z => z.startsWith('| [HubSpot CRM]'));
  assert(zeilen.length === 1 && /31 tools/.test(zeilen[0]) && /read-only/.test(zeilen[0]) && /segments/.test(zeilen[0]), 'README-Zeile');
});

test('7. Dateien: kein Gedankenstrich, kein U+FFFD, kein Steuerzeichen; Code reines ASCII; keine toten Ausweichnamen', async () => {
  for (const [name, text] of [['workflow.json', ROH], ['manifest.json', MAN_ROH]]) {
    assert(!STRICHE.test(text), name + ': Gedankenstrich');
    assert(!text.includes(String.fromCharCode(0xFFFD)), name + ': U+FFFD');
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 127) throw new Error(name + ': Steuerzeichen an Stelle ' + i);
    }
  }
  for (let i = 0; i < CODE.length; i++) if (CODE.charCodeAt(i) > 127) throw new Error('Code nicht ASCII an Stelle ' + i);
  // Ausweichnamen nur, wenn sie im Schema stehen: jedes gelesene input-Feld ist ein Feld irgendeines Werkzeugs
  const alle = new Set();
  for (const k of WERKZEUGE) for (const f of Object.keys(k.parameters.workflowInputs.value)) alle.add(f);
  const gelesen = new Set([...CODE.matchAll(/(?<![$\w])input\.([A-Za-z_]+)/g)].map(m => m[1]));
  assert(gelesen.size > 20, 'zu wenige gelesene Felder gefunden: ' + gelesen.size);
  for (const f of gelesen) assert(alle.has(f), 'der Code liest input.' + f + ', das kein Server-Knoten weitergibt');
  for (const tot of ['id', 'note_body', 'max_results']) assert(!gelesen.has(tot), 'toter Ausweichname input.' + tot);
  // Felder, die der Code ueber Listen liest (input[feld]): FELDER, VERKNUEPFT_FELDER, ID_FELD, create_task-Listen
  for (const f of ['associated_contact_id', 'associated_company_id', 'associated_deal_id', 'associated_ticket_id', 'contact_id', 'company_id', 'deal_id', 'ticket_id', 'priority', 'status', 'type']) assert(alle.has(f), 'Listenfeld ' + f);
  assert(CODE.includes("const API = 'https://api.hubapi.com';") && /2027-03/.test(CODE), 'Basis-Adresse oder Vermerk 2027-03');
});

test('8. gegen 1.0.0 (d0f1f9a): gleiche Kennungen, Positionen, Namen, Trigger, Kanten; jedes alte Feld bleibt', async () => {
  if (!alt) { console.log('     uebersprungen: ' + altGrund); return; }
  // Seit 2.2.0 kommen drei Werkzeuge dazu (Segmente); die Kanten der alten bleiben genau so
  const neu = ['search_segments', 'get_record_segments', 'get_segment_members'];
  const alteKanten = Object.fromEntries(Object.entries(WF.server.connections).filter(([k]) => !neu.includes(k)));
  assert(JSON.stringify(alteKanten) === JSON.stringify(alt.server.connections), 'Kanten');
  assert(neu.every(k => WF.server.connections[k]) && Object.keys(WF.server.connections).slice(-3).join(',') === neu.join(','), 'Kanten der Segmentwerkzeuge');
  assert(JSON.stringify(WF.server.nodes[0]) === JSON.stringify(alt.server.nodes[0]), 'Trigger');
  assert(JSON.stringify(WF.server.settings) === JSON.stringify(alt.server.settings) && WF.server.name === alt.server.name, 'Server-Einstellungen');
  assert(JSON.stringify(WF.sub.settings) === JSON.stringify(alt.sub.settings) && JSON.stringify(WF.sub.connections) === JSON.stringify(alt.sub.connections), 'Sub');
  assert(JSON.stringify(WF.sub.nodes[0]) === JSON.stringify(alt.sub.nodes[0]), 'Sub-Trigger');
  for (const a of alt.server.nodes.slice(1)) {
    const n = knoten(a.name);
    for (const k of ['id', 'name', 'type', 'typeVersion', 'position']) assert(JSON.stringify(n[k]) === JSON.stringify(a[k]), a.name + '.' + k);
    for (const f of Object.keys(a.parameters.workflowInputs.value)) assert(f in n.parameters.workflowInputs.value, a.name + ': altes Feld ' + f + ' fehlt');
  }
});

start();
