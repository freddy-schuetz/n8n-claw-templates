'use strict';
// Tests fuer Jira 1.4.3 (16.11.2026): search_issues sagt in der ersten Zeile, ob die Liste
// gekappt ist (GEKAPPT) oder vollstaendig, und zaehlt nur, was wirklich zu sehen ist. Vorher
// stand ein englischer Hinweis am Ende, den die Kuerzung auf 5.000 Zeichen bei langen Listen
// abschnitt; die Kopfzahl nannte dann mehr Vorgaenge, als zu sehen waren.
// Nur erfundene Werte. Aufruf: node templates/jira/test/jira-143.test.js
const fs = require('fs');
const path = require('path');

const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow.json'), 'utf8'));
const code = wf.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const logic = new AsyncFunction('$input', 'helpers', code);
const SITE = 'example.atlassian.net';
const API = 'https://' + SITE + '/rest/api/3';
const LISTE_MAX = Number((code.match(/const LISTE_MAX = (\d+);/) || [])[1]);
const STRICHE = new RegExp('[' + String.fromCharCode(0x2013) + String.fromCharCode(0x2014) + ']');

// Eingabe so, wie n8n sie dem Sub gibt: rohe Argumente als query, jedes Feld des
// Server-Knotens, nicht gesetzte als ''.
function eingabe(werkzeug, roh) {
  const knoten = wf.server.nodes.find(n => n.name === werkzeug);
  const felder = knoten ? Object.keys(knoten.parameters.workflowInputs.value) : [];
  const e = { query: Object.assign({}, roh) };
  for (const f of felder) if (f !== 'action') e[f] = '';
  for (const k of Object.keys(roh)) e[k] = roh[k];
  e.action = werkzeug;
  if (felder.includes('query')) e.query = typeof roh.query === 'string' ? roh.query : '';
  return e;
}

function vorgang(nr, summary, extra) {
  const fields = { summary, status: { name: 'Offen' }, issuetype: { name: 'Aufgabe' }, assignee: null, priority: { name: 'Mittel' } };
  if (extra !== undefined) fields.customfield_10001 = extra;
  return { key: 'AB-' + nr, fields };
}

function makeHelpers(antwort) {
  const log = [];
  async function httpRequest(req) {
    const url = String(req.url);
    const method = (req.method || 'GET').toUpperCase();
    log.push(method + ' ' + url);
    if (url.includes('/rest/v1/template_credentials')) return [
      { cred_key: 'atlassian_email', cred_value: 'bot@example.com' },
      { cred_key: 'atlassian_api_token', cred_value: 't' },
      { cred_key: 'atlassian_site', cred_value: SITE }];
    if (url === API + '/field') return [{ id: 'customfield_10001', name: 'Kampagne', custom: true, schema: { type: 'string' } }];
    if (method === 'GET' && url.startsWith(API + '/search/jql?')) return antwort;
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, log };
}
async function run(roh, antwort) {
  const m = makeHelpers(antwort);
  const out = await logic({ first: () => ({ json: eingabe('search_issues', roh) }) }, m.helpers);
  return { json: out[0].json, log: m.log };
}
const ersteZeile = t => String(t).split('\n')[0];
const vorgangsZeilen = t => String(t).split('\n').filter(l => /^AB-\d+ /.test(l));

const cases = [];
function test(n, f) { cases.push({ name: n, fn: f }); }
function assert(c, m) { if (!c) throw new Error(m); }

test('LISTE_MAX steht am Kopf der Logic (12000)', async () => {
  assert(LISTE_MAX === 12000, 'LISTE_MAX: ' + LISTE_MAX);
});

test('nextPageToken: erste Zeile GEKAPPT mit Zahl, limit erhoehen, kein englischer Hinweis', async () => {
  const issues = Array.from({ length: 20 }, (_, i) => vorgang(i + 1, 'Kurzer Titel ' + (i + 1)));
  const { json } = await run({ jql: 'project = AB ORDER BY created DESC' }, { issues, nextPageToken: 'abc' });
  assert(json.result, JSON.stringify(json));
  const z = ersteZeile(json.result);
  assert(z.startsWith('GEKAPPT: 20 Vorgaenge gezeigt, es gibt weitere Treffer'), z);
  assert(/limit erhoehen \(hoechstens 100\)/.test(z), z);
  assert(/Diese Liste ist nicht vollstaendig/.test(z), z);
  assert(!/more results available/i.test(json.result), 'englischer Hinweis steht noch drin');
  assert(!/truncated/i.test(json.result), 'truncated steht drin');
  assert(vorgangsZeilen(json.result).length === 20, 'Vorgaenge: ' + vorgangsZeilen(json.result).length);
});

test('limit 1 mit weiteren Treffern (Form der Rauchtest-Probe): Einzahl, ganze erste Zeile', async () => {
  const { json, log } = await run({ jql: 'created >= -3650d ORDER BY created DESC', limit: '1' }, { issues: [vorgang(1, 'Eins')], nextPageToken: 'x', isLast: false });
  assert(ersteZeile(json.result) === 'GEKAPPT: 1 Vorgang gezeigt, es gibt weitere Treffer. Diese Liste ist nicht vollstaendig. Mehr: limit erhoehen (hoechstens 100) oder jql eingrenzen (Status, Bearbeiter, Zeitraum).', ersteZeile(json.result));
  assert(log.some(u => /maxResults=1&/.test(u)), 'limit 1 nicht angefragt: ' + log.join(' | '));
});

test('isLast false ohne Token: ebenso GEKAPPT', async () => {
  const issues = Array.from({ length: 20 }, (_, i) => vorgang(i + 1, 'Titel ' + (i + 1)));
  const { json } = await run({ jql: 'project = AB' }, { issues, isLast: false });
  const z = ersteZeile(json.result);
  assert(z.startsWith('GEKAPPT: 20 Vorgaenge gezeigt, es gibt weitere Treffer'), z);
  assert(/limit erhoehen/.test(z), z);
});

test('isLast true: erste Zeile "Vorgaenge: 7, vollstaendig."', async () => {
  const issues = Array.from({ length: 7 }, (_, i) => vorgang(i + 1, 'Titel ' + (i + 1)));
  const { json } = await run({ jql: 'project = AB' }, { issues, isLast: true });
  assert(ersteZeile(json.result) === 'Vorgaenge: 7, vollstaendig.', ersteZeile(json.result));
  assert(!/GEKAPPT/.test(json.result), 'GEKAPPT bei vollstaendiger Liste');
  assert(vorgangsZeilen(json.result).length === 7, 'sieben Vorgaenge sichtbar');
});

test('100 lange Vorgaenge: gezeigt N von 100, N gleich den sichtbaren Zeilen, kein limit erhoehen', async () => {
  const lang = 'Titel mit viel Text '.repeat(12);
  const issues = Array.from({ length: 100 }, (_, i) => vorgang(i + 1, lang + (i + 1), 'Wert ' + 'x'.repeat(200) + ' ' + (i + 1)));
  const { json } = await run({ jql: 'project = AB', limit: '100' }, { issues, nextPageToken: 'weiter' });
  const z = ersteZeile(json.result);
  const m = z.match(/^GEKAPPT: gezeigt (\d+) von 100 geladenen Vorgaengen \(die Ausgabe waere sonst zu lang\), es gibt weitere Treffer\./);
  assert(m, z);
  const zeilen = vorgangsZeilen(json.result);
  assert(Number(m[1]) === zeilen.length, 'Kopf ' + m[1] + ', sichtbar ' + zeilen.length);
  assert(zeilen.length > 0 && zeilen.length < 100, 'sichtbar: ' + zeilen.length);
  assert(!/limit erhoehen/.test(z), 'limit erhoehen bei limit 100: ' + z);
  assert(/jql eingrenzen/.test(z), z);
  // jede Vorgangszeile hat direkt darunter ihre Zusatzzeile, keine Zusatzzeile steht allein
  const alle = json.result.split('\n').slice(1).filter(Boolean);
  for (let i = 0; i < alle.length; i += 2) {
    assert(/^AB-(\d+) /.test(alle[i]), 'Zeile ' + i + ' ist keine Vorgangszeile: ' + alle[i].slice(0, 40));
    const nr = alle[i].match(/^AB-(\d+) /)[1];
    assert(alle[i + 1] && alle[i + 1].startsWith('    Kampagne: Wert ') && alle[i + 1].endsWith(' ' + nr), 'Zusatzzeile fehlt oder gehoert nicht zu AB-' + nr);
  }
  const liste = json.result.slice(json.result.indexOf('\n') + 1);
  assert(liste.length <= LISTE_MAX, 'Liste ' + liste.length + ' Zeichen');
});

test('limit 100 mit Token und kurzer Liste: kein limit erhoehen', async () => {
  const issues = Array.from({ length: 100 }, (_, i) => vorgang(i + 1, 'T' + (i + 1)));
  const { json, log } = await run({ jql: 'project = AB', limit: '100' }, { issues, nextPageToken: 'weiter' });
  const z = ersteZeile(json.result);
  assert(z.startsWith('GEKAPPT: 100 Vorgaenge gezeigt, es gibt weitere Treffer'), z);
  assert(!/limit erhoehen/.test(z), z);
  assert(log.some(u => /maxResults=100/.test(u)), 'limit 100 nicht angefragt');
});

test('kurze Liste ohne Token, aber zu lang fuer die Ausgabe: nur "zu lang", kein "weitere Treffer"', async () => {
  const lang = 'Ein sehr langer Titel '.repeat(10);
  const issues = Array.from({ length: 60 }, (_, i) => vorgang(i + 1, lang + (i + 1), 'y'.repeat(250)));
  const { json } = await run({ jql: 'project = AB', limit: '60' }, { issues, isLast: true });
  const z = ersteZeile(json.result);
  const m = z.match(/^GEKAPPT: gezeigt (\d+) von 60 geladenen Vorgaengen \(die Ausgabe waere sonst zu lang\)\. Diese Liste ist nicht vollstaendig\./);
  assert(m, z);
  assert(Number(m[1]) === vorgangsZeilen(json.result).length, 'Zahl stimmt nicht');
  assert(!/weitere Treffer/.test(z) && !/limit erhoehen/.test(z), z);
});

test('schon der erste Vorgang zu lang: Vorgangszeile bleibt, Zusatzfelder gekuerzt, ehrlich gesagt', async () => {
  const issue = vorgang(1, 'Riesig', 'v');
  for (let i = 0; i < 80; i++) issue.fields['customfield_2' + String(i).padStart(4, '0')] = 'z'.repeat(290) + i;
  const { json } = await run({ jql: 'project = AB' }, { issues: [issue], isLast: true });
  const z = ersteZeile(json.result);
  assert(z.startsWith('GEKAPPT: gezeigt 1 von 1 geladenen Vorgaengen (die Ausgabe waere sonst zu lang, Zusatzfelder gekuerzt)'), z);
  assert(/weniger fields abfragen/.test(z), z);
  assert(vorgangsZeilen(json.result).length === 1, 'Vorgangszeile fehlt');
  assert(json.result.length <= LISTE_MAX + 400, 'Ausgabe ' + json.result.length);
});

test('umgeschriebene JQL: "(JQL used: ...)" steht in Zeile 2', async () => {
  const issues = [vorgang(1, 'Eins'), vorgang(2, 'Zwei')];
  const { json } = await run({ jql: '"Kampagne" = Sommer' }, { issues, isLast: true });
  const z = json.result.split('\n');
  assert(z[0] === 'Vorgaenge: 2, vollstaendig.', z[0]);
  assert(z[1] === '(JQL used: cf[10001] = Sommer)', z[1]);
  assert(/^AB-1 /.test(z[2]), z[2]);
});

test('unveraenderte JQL: keine Zeile "(JQL used"', async () => {
  const { json } = await run({ jql: 'project = AB' }, { issues: [vorgang(1, 'Eins')], isLast: true });
  assert(!/JQL used/.test(json.result), json.result);
});

test('kein Halbgeviert- oder Geviertstrich in den neuen Zeilen', async () => {
  const issues = Array.from({ length: 20 }, (_, i) => vorgang(i + 1, 'Titel ' + (i + 1)));
  for (const antwort of [{ issues, nextPageToken: 'x' }, { issues, isLast: true }, { issues, isLast: false }]) {
    const { json } = await run({ jql: '"Kampagne" = Sommer' }, antwort);
    assert(!STRICHE.test(json.result), 'Strich in: ' + json.result.split('\n').slice(0, 2).join(' / '));
  }
});

test('keine Treffer: Meldung wie bisher', async () => {
  const { json } = await run({ jql: 'project = AB' }, { issues: [], isLast: true });
  assert(/^No issues matched JQL: project = AB/.test(json.result), json.result);
});

(async () => {
  let ok = 0, fail = 0;
  for (const c of cases) {
    try { await c.fn(); ok++; console.log('ok   ' + c.name); }
    catch (e) { fail++; console.log('FAIL ' + c.name + '\n     ' + e.message); }
  }
  console.log('\n' + ok + ' von ' + (ok + fail) + ' Faellen bestanden');
  process.exit(fail ? 1 : 0);
})();
