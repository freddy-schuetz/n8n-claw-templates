'use strict';
// Tests fuer Confluence 1.10.0 (16.11.2026): get_page liest lange Seiten in Teilen (part 1, 2,
// ... oder last; die Logic nimmt auch offset an), die erste Zeile sagt GEKUERZT oder
// vollstaendig und nennt den naechsten Aufruf. Der Lesetext benennt eingebettete Inhalte
// (Jira-Listen, Dateien, Einbettungen, unbekannte Makros und Elemente) statt sie still zu
// verlieren, setzt eine Zeile je Tabellenzeile und loest Entities auf. Vorher war nach 5.000
// Zeichen Schluss, Makros verschwanden spurlos, Tabellenzellen klebten, Umlaute standen als
// Entity im Text. Nur erfundene Werte.
// Das Feld part bietet der Server-Knoten get_page an; die Eingabe unten setzt es wie n8n.
// Aufruf: node templates/confluence/test/lesen-teile.test.js
const fs = require('fs');
const path = require('path');

const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow.json'), 'utf8'));
const code = wf.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const logic = new AsyncFunction('$input', 'helpers', code);
const SITE = 'example.atlassian.net';
const V2 = 'https://' + SITE + '/wiki/api/v2';
const konst = n => Number((code.match(new RegExp('const ' + n + ' = (\\d+);')) || [])[1]);
const TEIL = konst('TEIL_ZEICHEN'), TEIL_S = konst('TEIL_ZEICHEN_STORAGE'), UEBER = konst('UEBERLAPPUNG');
const ae = String.fromCharCode(228), oe = String.fromCharCode(246), ue = String.fromCharCode(252), ss = String.fromCharCode(223);
const MARKEN = new RegExp('[' + String.fromCharCode(0xE000) + String.fromCharCode(0xE001) + ']');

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

// seiten: id -> { storage, adf, kommentare }
function makeHelpers(seiten) {
  const log = [];
  async function httpRequest(req) {
    const url = String(req.url);
    const method = (req.method || 'GET').toUpperCase();
    if (url.includes('/rest/v1/template_credentials')) return [
      { cred_key: 'atlassian_email', cred_value: 'b@example.com' },
      { cred_key: 'atlassian_api_token', cred_value: 't' },
      { cred_key: 'atlassian_site', cred_value: SITE }];
    log.push(method + ' ' + url);
    let m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/pages\/(\d+)(\?body-format=(storage|atlas_doc_format))?$/);
    if (method === 'GET' && m && seiten[m[1]]) {
      const s = seiten[m[1]];
      if (m[3] === 'atlas_doc_format') return { id: m[1], body: { atlas_doc_format: { value: s.adf ? JSON.stringify(s.adf) : '' } } };
      return { id: m[1], title: 'Musterseite', spaceId: '33001', parentId: '1000000000', authorId: 'abc', createdAt: '2026-11-01T08:00:00.000Z',
        version: { number: 7 }, body: { storage: { value: s.storage || '' } }, _links: { webui: '/spaces/AB/pages/' + m[1] + '/Musterseite', tinyui: s.tinyui } };
    }
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/pages\/(\d+)\/footer-comments\?body-format=storage&limit=50$/);
    if (method === 'GET' && m && seiten[m[1]]) return { results: (seiten[m[1]].kommentare || []).map((k, i) => ({ id: String(500 + i), body: { storage: { value: k } } })) };
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, log };
}
async function lese(roh, seiten, werkzeug) {
  const m = makeHelpers(seiten);
  const out = await logic({ first: () => ({ json: eingabe(werkzeug || 'get_page', roh) }) }, m.helpers);
  const j = out[0].json;
  const r = j.result || '';
  let body = null;
  const i = r.indexOf('\nBody:\n');
  const s = r.search(/\nBody \(storage[^\n]*\):\n/);
  if (i >= 0) body = r.slice(i + 7, r.lastIndexOf('\n\n(Ende '));
  else if (s >= 0) { const a = r.indexOf(':\n', s) + 2; body = r.slice(a, r.lastIndexOf('\n\n(Ende ')); }
  return { json: j, log: m.log, out: r, erste: (j.result || j.error || '').split('\n')[0], body };
}
const bereich = z => { const m = z.match(/\(Zeichen (\d+) bis (\d+) von (\d+)\)/); return m ? { a: Number(m[1]), b: Number(m[2]), n: Number(m[3]) } : null; };

const cases = [];
function test(n, f) { cases.push({ name: n, fn: f }); }
function assert(c, m) { if (!c) throw new Error(m); }
const P = '1000000001';

// --- 1. die 14 Randfaelle (Prototyp c05, mit erfundenem Inhalt), Ergebnis woertlich ---
const RANDFAELLE = [
  ['JQL mit <', '<p>Vor</p><ac:structured-macro ac:name="jira"><ac:parameter ac:name="jqlQuery">project = AB AND created &lt; -30d AND status != Done</ac:parameter></ac:structured-macro><p>Nach dem Makro wichtiger Text</p>',
    'Vor\n[Eingebettete Jira-Liste, JQL: project = AB AND created < -30d AND status != Done: Inhalt hier nicht enthalten, mit Jira search_issues abrufen]\nNach dem Makro wichtiger Text'],
  ['JQL mit >=, & und Anfuehrungszeichen', '<ac:structured-macro ac:name="jira"><ac:parameter ac:name="jqlQuery">created &gt;= -7d AND summary ~ &quot;A &amp; B&quot;</ac:parameter></ac:structured-macro>',
    '[Eingebettete Jira-Liste, JQL: created >= -7d AND summary ~ "A & B": Inhalt hier nicht enthalten, mit Jira search_issues abrufen]'],
  ['eingebundene Seite mit &amp; im Titel', '<ac:structured-macro ac:name="include"><ac:parameter ac:name=""><ac:link><ri:page ri:content-title="Rad &amp; Bike" /></ac:link></ac:parameter></ac:structured-macro>',
    '[Eingebundene Seite "Rad & Bike": Inhalt hier nicht enthalten, mit get_page_by_title lesen]'],
  ['Label mit Umlaut als Entity', '<ac:structured-macro ac:name="contentbylabel"><ac:parameter ac:name="labels">gr&uuml;n</ac:parameter></ac:structured-macro>',
    '[Liste nach Label gr' + ue + 'n: hier nicht enthalten, mit search_by_label abrufen]'],
  ['Datum', '<p>F&auml;llig am <time datetime="2026-11-20" /> bei Muster</p>', 'F' + ae + 'llig am 20.11.2026 bei Muster'],
  ['Aufgabenliste', '<ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>Angebot schicken</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body>Termin fixieren</ac:task-body></ac:task></ac:task-list>',
    '[ ] Angebot schicken\n[x] Termin fixieren'],
  ['view-file', '<p>Leitfaden:</p><ac:structured-macro ac:name="view-file"><ac:parameter ac:name="name"><ri:attachment ri:filename="Leitfaden.pdf" /></ac:parameter></ac:structured-macro><p>Ende</p>',
    'Leitfaden:\n[Eingebettete Datei Leitfaden.pdf: hier nicht lesbar]\nEnde'],
  ['Bild', '<p>Logo</p><ac:image><ri:attachment ri:filename="logo.png" /></ac:image>', 'Logo\n[Bild logo.png]'],
  ['Smart-Link-Einbettung', '<p><a href="https://example.com/x" data-card-appearance="embed">https://example.com/x</a></p>', '[Eingebetteter Link: https://example.com/x]'],
  ['Link mit Adresse', '<p>Siehe <a href="https://example.com/regel.pdf">hier</a>.</p>', 'Siehe hier (https://example.com/regel.pdf).'],
  ['Emoji', '<p>Super <ac:emoticon ac:name="smile" ac:emoji-fallback="' + String.fromCodePoint(0x1F642) + '" /></p>', 'Super ' + String.fromCodePoint(0x1F642)],
  ['unbekanntes Makro ohne Koerper', '<p>A</p><ac:structured-macro ac:name="roadmap" ac:schema-version="1" /><p>B</p>', 'A\n[Makro roadmap: Inhalt hier nicht enthalten]\nB'],
  ['Code mit CDATA', '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[if (a < b && c > d) x();]]></ac:plain-text-body></ac:structured-macro>', 'if (a < b && c > d) x();'],
  ['Tabelle, eine Zeile je Tabellenzeile', '<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table><p>Nach</p>', '| A | B |\n| 1 | 2 |\n\nNach'],
];
test('1. die 14 Randfaelle ergeben woertlich den erwarteten Lesetext', async () => {
  for (const [name, storage, erwartet] of RANDFAELLE) {
    const r = await lese({ page_id: P }, { [P]: { storage } });
    assert(r.body === erwartet, name + ': ' + JSON.stringify(r.body) + ' statt ' + JSON.stringify(erwartet));
    assert(r.erste.startsWith('Lesetext vollstaendig (' + erwartet.length + ' Zeichen).'), name + ': ' + r.erste);
  }
});

test('1b. eingebettete Inhalte zaehlen in der ersten Zeile, Bilder, Datum und Code nicht', async () => {
  const zaehl = { 'JQL mit <': 'Jira-Liste', 'view-file': 'Datei', 'Smart-Link-Einbettung': 'Link', 'unbekanntes Makro ohne Koerper': 'Makro roadmap', 'eingebundene Seite mit &amp; im Titel': 'eingebundene Seite' };
  for (const [name, storage] of RANDFAELLE) {
    const r = await lese({ page_id: P }, { [P]: { storage } });
    if (zaehl[name]) assert(r.erste.endsWith(' Eingebettete Inhalte fehlen hier: 1 (' + zaehl[name] + '); die Platzhalter in eckigen Klammern sagen, wie man sie abruft.'), name + ': ' + r.erste);
    else if (['Datum', 'Bild', 'Code mit CDATA', 'Emoji', 'Aufgabenliste', 'Link mit Adresse', 'Tabelle, eine Zeile je Tabellenzeile'].includes(name)) assert(!/Eingebettete Inhalte/.test(r.erste), name + ': ' + r.erste);
  }
});

test('2. verschachtelt: Jira-Liste im Aufklapp-Bereich, Unterseiten im Info-Kasten', async () => {
  const storage = '<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">Mehr dazu</ac:parameter><ac:rich-text-body><p>Innen</p>'
    + '<ac:structured-macro ac:name="jira"><ac:parameter ac:name="server">System Jira</ac:parameter><ac:parameter ac:name="jqlQuery">project = AB</ac:parameter></ac:structured-macro></ac:rich-text-body></ac:structured-macro>'
    + '<ac:structured-macro ac:name="info"><ac:parameter ac:name="icon">true</ac:parameter><ac:parameter ac:name="title">Hinweisfeld</ac:parameter><ac:rich-text-body><p>Lies das</p><ac:structured-macro ac:name="children"><ac:parameter ac:name="all">true</ac:parameter></ac:structured-macro></ac:rich-text-body></ac:structured-macro>';
  const r = await lese({ page_id: P }, { [P]: { storage } });
  assert(r.body === '[+] Mehr dazu\nInnen\n[Eingebettete Jira-Liste, JQL: project = AB: Inhalt hier nicht enthalten, mit Jira search_issues abrufen]\n[Info] Hinweisfeld\nLies das\n[Liste der Unterseiten: hier nicht enthalten, mit list_children abrufen]', JSON.stringify(r.body));
  assert(!/true|System Jira/.test(r.body), 'Parameterrest: ' + r.body);
  assert(/Eingebettete Inhalte fehlen hier: 2 \(Jira-Liste, Unterseiten\)/.test(r.erste), r.erste);
});

// --- Seite mit rund 30.000 Zeichen Lesetext, Jira-Liste in Teil 1, unbekanntes Makro in Teil 3 ---
const ZEILEN = [];
for (let i = 1; i <= 480; i++) ZEILEN.push('Zeile ' + String(i).padStart(4, '0') + ' ' + 'abcdefghij'.repeat(5));
const JIRA_PH = '[Eingebettete Jira-Liste, JQL: project = CD: Inhalt hier nicht enthalten, mit Jira search_issues abrufen]';
const ROAD_PH = '[Makro roadmap: Inhalt hier nicht enthalten]';
const LANG_STORAGE = ZEILEN.map((z, i) => '<p>' + z + '</p>'
  + (i === 9 ? '<ac:structured-macro ac:name="jira"><ac:parameter ac:name="jqlQuery">project = CD</ac:parameter></ac:structured-macro>' : '')
  + (i === 469 ? '<ac:structured-macro ac:name="roadmap" />' : '')).join('');
const LANG_TEXT = ZEILEN.slice(0, 10).concat([JIRA_PH], ZEILEN.slice(10, 470), [ROAD_PH], ZEILEN.slice(470)).join('\n');
const LANG = { [P]: { storage: LANG_STORAGE } };

test('3. 30.000 Zeichen: drei Teile, zusammen genau der Text, Schnitt am Zeilenumbruch, Hinweis je Teil', async () => {
  assert(LANG_TEXT.length > 2 * TEIL + TEIL * 0.2 && LANG_TEXT.length < 3 * TEIL, 'Testseite hat ' + LANG_TEXT.length);
  const r1 = await lese({ page_id: P }, LANG);
  assert(r1.erste.startsWith('GEKUERZT: Lesetext Teil 1 von 3 (Zeichen 1 bis '), r1.erste);
  assert(r1.erste.includes('). Weiter mit get_page, page_id ' + P + ', part 2. Den Schluss liefert part last.'), r1.erste);
  assert(r1.erste.includes(' Eingebettete Inhalte fehlen hier: 1 (Jira-Liste); die Platzhalter in eckigen Klammern sagen, wie man sie abruft.'), r1.erste);
  assert(r1.out.includes('\n(Ende von Teil 1 von 3. Weiter mit part 2.)\n'), 'Fuss Teil 1');
  const teile = [r1];
  for (const p of ['2', '3']) teile.push(await lese({ page_id: P, part: p }, LANG));
  assert(teile[1].erste.startsWith('GEKUERZT: Lesetext Teil 2 von 3 (Zeichen ') && teile[1].erste.includes('). Weiter mit part 3, den Anfang liefert part 1.'), teile[1].erste);
  assert(!/Eingebettete Inhalte/.test(teile[1].erste), 'Teil 2 hat keine Platzhalter: ' + teile[1].erste);
  assert(teile[2].erste.startsWith('GEKUERZT: Lesetext Teil 3 von 3 (Zeichen ') && teile[2].erste.includes('), der Schluss der Seite. Den Anfang liefert part 1.'), teile[2].erste);
  assert(teile[2].erste.includes('Eingebettete Inhalte fehlen hier: 1 (Makro roadmap)'), teile[2].erste);
  assert(teile[2].out.includes('\n(Ende der Seite.)\n'), 'Fuss letzter Teil');
  let ende = 0;
  for (let k = 0; k < 3; k++) {
    const b = bereich(teile[k].erste);
    assert(b && b.n === LANG_TEXT.length, 'Bereich ' + k + ': ' + teile[k].erste);
    assert(b.a === ende + 1, 'Teil ' + (k + 1) + ' beginnt bei ' + b.a + ', erwartet ' + (ende + 1));
    assert(teile[k].body === LANG_TEXT.slice(b.a - 1, b.b), 'Teil ' + (k + 1) + ' weicht vom Text ab');
    assert(b.b - b.a + 1 <= TEIL * 1.2, 'Teil zu gross');
    if (k < 2) assert(teile[k].body.endsWith('\n'), 'Teil ' + (k + 1) + ' endet nicht am Zeilenumbruch');
    ende = b.b;
  }
  assert(teile.map(t => t.body).join('') === LANG_TEXT, 'Teile zusammen sind nicht der ganze Text');
  assert(!teile[1].out.includes('Space id:') && teile[1].out.includes('Version: 7'), 'ab Teil 2 nur Titel und Version');
  assert(r1.out.includes('Space id: 33001') && r1.out.includes('Author id: abc'), 'Teil 1 mit vollem Kopf');
});

test('4. part last: Fenster bis 12.000 Zeichen, endet am Seitenende, beginnt am Zeilenanfang', async () => {
  for (const wort of ['last', 'Letzter', 'ende', 'SCHLUSS', 'last part']) {
    const r = await lese({ page_id: P, part: wort }, LANG);
    assert(r.erste.startsWith('GEKUERZT: Schlussteil des Lesetexts (Zeichen '), wort + ': ' + r.erste);
    assert(r.erste.includes('). Den Anfang liefert part 1.'), r.erste);
    const b = bereich(r.erste);
    assert(b.b === LANG_TEXT.length && b.n === LANG_TEXT.length, 'endet nicht am Seitenende');
    assert(b.b - b.a + 1 <= TEIL, 'Fenster zu gross: ' + (b.b - b.a + 1));
    assert(b.b - b.a + 1 >= TEIL * 0.8, 'Fenster ist nicht das Seitenende in voller Breite: ' + (b.b - b.a + 1));
    assert(LANG_TEXT[b.a - 2] === '\n', 'Fenster beginnt nicht am Zeilenanfang');
    assert(r.body === LANG_TEXT.slice(b.a - 1), 'Fenster weicht vom Text ab');
    assert(r.erste.includes('Eingebettete Inhalte fehlen hier: 1 (Makro roadmap)'), r.erste);
    assert(r.out.includes('\n(Ende der Seite.)\n'), 'Fuss');
  }
});

test('5. part 9 bei 3 Teilen und part x: ehrliche Fehler; part x ohne Atlassian-Aufruf', async () => {
  const r9 = await lese({ page_id: P, part: '9' }, LANG);
  assert(r9.json.error === 'Confluence get_page: Teil 9 gibt es nicht: die Seite hat 3 Teile (part 1 bis 3, oder part last).', JSON.stringify(r9.json));
  for (const falsch of ['x', '0', '-1', 'zwei', '2.5', '10000']) {
    const r = await lese({ page_id: P, part: falsch }, LANG);
    assert(r.json.error === 'Confluence get_page: part muss eine Zahl ab 1 oder last sein, war: ' + falsch + '.', falsch + ': ' + JSON.stringify(r.json));
    assert(r.log.length === 0, falsch + ': Aufruf trotz Fehler');
  }
  const kurz = await lese({ page_id: P, part: '2' }, { [P]: { storage: '<p>Kurz</p>' } });
  assert(kurz.json.error === 'Confluence get_page: Teil 2 gibt es nicht: die Seite hat 1 Teil (part 1, oder part last).', JSON.stringify(kurz.json));
  const zahl = await lese({ page_id: P, part: 2 }, LANG);
  assert(zahl.erste.startsWith('GEKUERZT: Lesetext Teil 2 von 3'), 'part als Zahl: ' + zahl.erste);
});

test('6. offset waehlt den Teil, hinter dem Ende Fehler, part schlaegt offset', async () => {
  const t1 = bereich((await lese({ page_id: P }, LANG)).erste);
  const t2 = bereich((await lese({ page_id: P, part: '2' }, LANG)).erste);
  const mitte = Math.floor((t2.a + t2.b) / 2);
  const r = await lese({ page_id: P, offset: String(mitte) }, LANG);
  assert(r.erste.startsWith('GEKUERZT: Lesetext Teil 2 von 3'), 'offset Mitte: ' + r.erste);
  const grenze = await lese({ page_id: P, offset: String(t1.b) }, LANG);
  assert(grenze.erste.startsWith('GEKUERZT: Lesetext Teil 2 von 3'), 'offset = bis von Teil 1: ' + grenze.erste);
  const anfang = await lese({ page_id: P, offset: '0' }, LANG);
  assert(anfang.erste.startsWith('GEKUERZT: Lesetext Teil 1 von 3'), 'offset 0: ' + anfang.erste);
  const weit = await lese({ page_id: P, offset: '40000' }, LANG);
  assert(weit.json.error === 'Confluence get_page: offset 40000 liegt hinter dem Ende der Seite (' + LANG_TEXT.length + ' Zeichen).', JSON.stringify(weit.json));
  const beide = await lese({ page_id: P, part: '3', offset: '0' }, LANG);
  assert(beide.erste.startsWith('GEKUERZT: Lesetext Teil 3 von 3'), 'part gilt: ' + beide.erste);
  const falsch = await lese({ page_id: P, offset: 'abc' }, LANG);
  assert(falsch.json.error === 'Confluence get_page: offset muss eine Zahl ab 0 sein, war: abc.', JSON.stringify(falsch.json));
});

test('7. kurze Seite: vollstaendig, voller Kopf, Fuss (Ende der Seite.)', async () => {
  const r = await lese({ page_id: P }, { [P]: { storage: '<h2>Titel</h2><p>Gr&uuml;&szlig;e an alle</p>' } });
  assert(r.body === '## Titel\nGr' + ue + ss + 'e an alle', JSON.stringify(r.body));
  assert(r.erste === 'Lesetext vollstaendig (' + r.body.length + ' Zeichen).', r.erste);
  const zeilen = r.out.split('\n');
  assert(zeilen[1] === '**Musterseite** [Page id: ' + P + ']', zeilen[1]);
  assert(r.out.includes('Space id: 33001\nParent id: 1000000000\nVersion: 7  (pass this as expected_version to update_page for a safe edit)\nAuthor id: abc\nCreated: 2026-11-01\n'), 'Kopf: ' + r.out);
  assert(r.out.endsWith('\n\n(Ende der Seite.)\nhttps://' + SITE + '/wiki/spaces/AB/pages/' + P + '/Musterseite'), 'Fuss und Adresse: ' + r.out.slice(-120));
  const leer = await lese({ page_id: P }, { [P]: { storage: '', adf: null } });
  assert(leer.erste === 'Lesetext vollstaendig (0 Zeichen).' && leer.out.includes('\nBody: (empty)\n'), leer.out);
});

// --- Storage mit rund 58.000 Zeichen ---
const ST = [];
for (let i = 1; ST.join('').length < 58000; i++) {
  ST.push(i % 25 === 0
    ? '<table><tbody><tr><td><p>Zelle ' + i + '</p></td><td><p>' + 'Wert '.repeat(30) + '</p></td></tr></tbody></table>'
    : '<p>Absatz ' + String(i).padStart(5, '0') + ' mit Text &auml;' + 'x'.repeat(60 + (i % 37)) + '</p>');
}
const STORAGE_LANG = ST.join('');

test('8. format storage, rund 58.000 Zeichen: hoechstens 3 Teile, Schnitt nach >, Ueberlappung ab <', async () => {
  const S = { [P]: { storage: STORAGE_LANG } };
  const r1 = await lese({ page_id: P, format: 'storage' }, S);
  const n = Number((r1.erste.match(/^GEKUERZT: Storage-Markup Teil 1 von (\d+) /) || [])[1]);
  assert(n >= 2 && n <= 3, 'Teile: ' + r1.erste);
  assert(r1.erste.includes('. Weiter mit get_page, page_id ' + P + ', format storage, part 2 (jeder Teil beginnt mindestens ' + UEBER + ' Zeichen vor dem Ende des vorigen). Nur ein Ausschnitt: nie mit update_page zurueckschreiben.'), r1.erste);
  assert(r1.out.includes('\nAchtung: Das ist nur ein Ausschnitt des Markups. Schreib ihn nie mit update_page zurueck, das loescht den Rest der Seite.'), 'Achtung-Satz fehlt');
  assert(!/WARNING|TRUNCATED/.test(r1.out), 'englische Warnung steht noch drin');
  const teile = [r1];
  for (let k = 2; k <= n; k++) teile.push(await lese({ page_id: P, format: 'storage', part: String(k) }, S));
  const b = teile.map(t => bereich(t.erste));
  for (let k = 0; k < n; k++) {
    assert(teile[k].body === STORAGE_LANG.slice(b[k].a - 1, b[k].b), 'Teil ' + (k + 1) + ' weicht ab');
    assert(b[k].b - b[k].a + 1 >= 4000, 'Splitterteil ' + (k + 1) + ': ' + (b[k].b - b[k].a + 1));
    assert(b[k].b - b[k].a + 1 <= TEIL_S * 1.2, 'Teil zu gross');
    if (k < n - 1) assert(STORAGE_LANG[b[k].b - 1] === '>', 'Teil ' + (k + 1) + ' endet nicht nach >');
    if (k > 0) {
      assert(STORAGE_LANG[b[k].a - 1] === '<', 'Teil ' + (k + 1) + ' beginnt nicht an <');
      const ueber = b[k - 1].b - (b[k].a - 1);
      assert(ueber >= UEBER && ueber <= 2 * UEBER, 'Ueberlappung ' + ueber);
      // jede Stelle bis UEBER Zeichen, die ueber die Grenze reicht, steht ganz im naechsten Teil
      for (let s = b[k - 1].b - UEBER + 1; s < b[k - 1].b; s++) {
        assert(s >= b[k].a - 1 && s + UEBER <= b[k].b, 'Stelle ab ' + s + ' steht in keinem Teil ganz');
      }
    }
  }
  assert(b[0].a === 1 && b[n - 1].b === STORAGE_LANG.length, 'deckt nicht die ganze Seite ab');
  assert(teile[n - 1].erste.includes(', der Schluss der Seite. Den Anfang liefert part 1. Nur ein Ausschnitt'), teile[n - 1].erste);
  const last = await lese({ page_id: P, format: 'storage', part: 'last' }, S);
  const bl = bereich(last.erste);
  assert(last.erste.startsWith('GEKUERZT: Schlussteil des Storage-Markups (Zeichen '), last.erste);
  assert(bl.b === STORAGE_LANG.length && bl.b - bl.a + 1 <= TEIL_S && STORAGE_LANG[bl.a - 1] === '<', 'Schlussfenster Storage');
  assert(last.body === STORAGE_LANG.slice(bl.a - 1), 'Schlussfenster weicht ab');
});

test('8b. kurze Storage-Seite wie bisher, ganz', async () => {
  const st = '<p>Kurz &amp; gut</p><ac:structured-macro ac:name="toc" />';
  const r = await lese({ page_id: P, format: 'storage' }, { [P]: { storage: st } });
  assert(r.erste === 'Storage-Markup vollstaendig (' + st.length + ' Zeichen).', r.erste);
  assert(r.out.includes('\nBody (storage format, use exactly this markup when updating):\n' + st + '\n\n(Ende der Seite.)\n'), r.out);
  const adf = await lese({ page_id: P, format: 'storage' }, { [P]: { storage: '' } });
  assert(adf.erste === 'Storage-Markup vollstaendig (0 Zeichen).' && adf.out.includes('Body: (no storage representation, this content is ADF only)'), adf.out);
});

test('9. Emoji genau am harten Schnitt: kein Ersatzzeichen, Teile zusammen gleich dem Text', async () => {
  const E = String.fromCodePoint(0x1F600);
  const text = 'a'.repeat(TEIL - 1) + E + 'b'.repeat(5000);
  const S = { [P]: { storage: '<p>' + text + '</p>' } };
  const r1 = await lese({ page_id: P }, S);
  const r2 = await lese({ page_id: P, part: '2' }, S);
  for (const r of [r1, r2]) assert(Buffer.from(r.out, 'utf8').toString('utf8') === r.out, 'ungepaartes Ersatzzeichen in: ' + r.erste);
  assert(r1.body + r2.body === text, 'Teile zusammen ungleich dem Text');
  assert(r1.body.length === TEIL - 1 && r2.body.startsWith(E), 'Schnitt nicht vor dem Emoji: ' + r1.body.length);
  const last = await lese({ page_id: P, part: 'last' }, { [P]: { storage: '<p>' + 'c'.repeat(9000) + E + 'd'.repeat(TEIL - 1) + '</p>' } });
  assert(Buffer.from(last.out, 'utf8').toString('utf8') === last.out, 'Schlussfenster trennt ein Ersatzpaar');
});

test('10. Live Doc (ADF): Jira-Erweiterung, Makro mit Koerper, Einbettung, unbekannte Erweiterung', async () => {
  const adf = { type: 'doc', version: 1, content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Einleitung' }] },
    { type: 'extension', attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'jira', parameters: { macroParams: { jqlQuery: { value: 'project = AB AND created < -7d' } } } } },
    { type: 'bodiedExtension', attrs: { extensionKey: 'details' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Eigenschaft drin' }] }] },
    { type: 'bodiedExtension', attrs: { extensionKey: 'ui-tabs' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Reiter drin' }] }] },
    { type: 'embedCard', attrs: { url: 'https://example.com/video', layout: 'center' } },
    { type: 'extension', attrs: { extensionKey: 'roadmap-planner' } },
    { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'x', type: 'file', alt: 'plan.pdf' } }] },
  ] };
  const r = await lese({ page_id: P }, { [P]: { storage: '', adf } });
  assert(r.out.includes('Format: ADF only'), 'ADF-Hinweis fehlt');
  for (const teil of ['Einleitung', '[Eingebettete Jira-Liste, JQL: project = AB AND created < -7d: Inhalt hier nicht enthalten, mit Jira search_issues abrufen]',
    'Eigenschaft drin', '[Makro ui-tabs]\nReiter drin', '[Eingebetteter Link: https://example.com/video]',
    '[Eingebettetes Element roadmap-planner: Inhalt hier nicht enthalten]', '[attachment plan.pdf]']) {
    assert(r.body.includes(teil), 'fehlt: ' + teil + ' in ' + JSON.stringify(r.body));
  }
  assert(r.erste.includes('Eingebettete Inhalte fehlen hier: 3 (Jira-Liste, Link, Element roadmap-planner)'), r.erste);
  assert(!MARKEN.test(r.out), 'Marke im Text');
});

test('11. erste Zeile immer unter 500 Zeichen mit erlaubtem Anfang, Ausgabe begrenzt', async () => {
  const viele = Array.from({ length: 12 }, (_, i) => '<ac:structured-macro ac:name="nr' + i + '-sehr-langer-makroname-aus-einer-erweiterung" />').join('');
  const k = (() => { const b = Buffer.alloc(8); b.writeUInt32LE(1000000001 % 4294967296, 0); b.writeUInt32LE(0, 4); return b.toString('base64').replace(/=+$/, '').replace(/A+$/, '').replace(/\//g, '-').replace(/\+/g, '_'); })();
  const seiten = { [P]: { storage: viele + LANG_STORAGE, tinyui: '/x/' + k } };
  const proben = [];
  for (const roh of [{}, { part: '2' }, { part: '3' }, { part: 'last' }, { format: 'storage' }, { format: 'storage', part: 'last' }]) {
    proben.push(await lese(Object.assign({ page_id: 'https://' + SITE + '/wiki/x/' + k }, roh), seiten));
  }
  proben.push(await lese({ page_id: P }, { [P]: { storage: '<p>kurz</p>' } }));
  proben.push(await lese({ page_id: P, format: 'storage' }, { [P]: { storage: '<p>kurz</p>' } }));
  for (const r of proben) {
    assert(r.json.result, JSON.stringify(r.json).slice(0, 200));
    assert(r.erste.length < 500, 'erste Zeile ' + r.erste.length + ' Zeichen: ' + r.erste);
    assert(/^(GEKUERZT: |Lesetext vollstaendig|Storage-Markup vollstaendig)/.test(r.erste), r.erste);
    const grenze = (/Storage-Markup/.test(r.erste) ? TEIL_S : TEIL) * 1.2 + 1500;
    assert(r.out.length <= grenze, 'Ausgabe ' + r.out.length + ' > ' + grenze);
    assert(!MARKEN.test(r.out) && !/truncated/.test(r.out), 'Marke oder truncated in der Ausgabe');
  }
  assert(/Kurzlink \S+ aufgeloest zu Seite 1000000001 \(geprueft\)\./.test(proben[0].erste), proben[0].erste);
  assert(/Eingebettete Inhalte fehlen hier: 13 \(/.test(proben[0].erste) && /, \.\.\.\)/.test(proben[0].erste), proben[0].erste);
});

test('12. Leistung: 400.000 Zeichen mit 300 Makros im Median unter 2 s, doppelte Groesse hoechstens dreifache Rechenzeit', async () => {
  // Vorher eine Einzelmessung gegen 200 ms: unter Last rot ohne Fehler (Pruefung 16.11.2026: 6 von 13 Laeufen).
  // Jetzt abwechselnd 5 Laeufe je Groesse nach je einem Aufwaermlauf. Der Median der Laufzeit gegen eine feste Grenze
  // faengt grobe Rueckfaelle. Das Verhaeltnis der Mediane der Rechenzeit des Prozesses (800.000 gegen 400.000 Zeichen,
  // linear rund 2, gemessen 1,7 bis 1,8) faengt quadratisches Wachstum (rund 4), auch unter der festen Grenze; die
  // Rechenzeit haengt kaum an der Last anderer Prozesse. Verfehlt eine Messreihe eine Grenze, entscheidet eine zweite
  // (ein echter Rueckfall verfehlt beide).
  const seite = ziel => {
    const teile = [];
    for (let i = 0; i < 300; i++) {
      if (i % 3 === 0) teile.push('<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">T' + i + '</ac:parameter><ac:rich-text-body><p>Innen ' + i + '</p><ac:structured-macro ac:name="jira"><ac:parameter ac:name="jqlQuery">project = AB AND created &lt; -' + i + 'd</ac:parameter></ac:structured-macro></ac:rich-text-body></ac:structured-macro>');
      else if (i % 3 === 1) teile.push('<ac:structured-macro ac:name="unbekannt-' + i + '" />');
      else teile.push('<ac:structured-macro ac:name="info"><ac:rich-text-body><table><tbody><tr><td><p>a' + i + '</p></td><td><p>b</p></td></tr></tbody></table></ac:rich-text-body></ac:structured-macro>');
      teile.push('<p>' + 'Text mit Inhalt &auml;&ouml;&uuml; und <a href="https://example.com/' + i + '">Link</a> '.repeat(14) + '</p>');
    }
    let st = teile.join('');
    while (st.length < ziel) st += '<p>' + 'Fuelltext '.repeat(50) + '</p>';
    return st;
  };
  const messen = async st => {
    const t0 = process.hrtime.bigint(), c0 = process.cpuUsage();
    const r = await lese({ page_id: P }, { [P]: { storage: st } });
    const c = process.cpuUsage(c0);
    assert(r.json.result, JSON.stringify(r.json).slice(0, 200));
    return { ms: Number(process.hrtime.bigint() - t0) / 1e6, cpu: (c.user + c.system) / 1000 };
  };
  const median = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const st1 = seite(400000), st2 = seite(800000);
  assert(st1.length >= 400000 && st2.length >= 800000, 'Seite zu kurz');
  await messen(st1);
  await messen(st2);
  const reihe = async () => {
    const a = [], b = [];
    for (let i = 0; i < 5; i++) { a.push(await messen(st1)); b.push(await messen(st2)); }
    const ms = median(a.map(x => x.ms)), c1 = median(a.map(x => x.cpu)), c2 = median(b.map(x => x.cpu));
    return { ms, faktor: c2 / Math.max(c1, 1), text: 'Median ' + ms.toFixed(1) + ' ms bei 400.000 Zeichen, Rechenzeit ' + c1.toFixed(1) + ' gegen ' + c2.toFixed(1) + ' ms (Faktor ' + (c2 / Math.max(c1, 1)).toFixed(2) + ')' };
  };
  const gut = m => m.ms < 2000 && m.faktor <= 3;
  const erste = await reihe();
  const zweite = gut(erste) ? null : await reihe();
  assert(gut(erste) || gut(zweite), 'beide Messreihen verfehlen eine Grenze: ' + erste.text + '; ' + (zweite && zweite.text));
});

test('13. list_comments_on_page nutzt denselben Lesetext (Entities, Platzhalter)', async () => {
  const seiten = { [P]: { kommentare: ['<p>Gr&uuml;&szlig;e &amp; Dank</p>', '<p>Siehe</p><ac:structured-macro ac:name="jira"><ac:parameter ac:name="key">AB-7</ac:parameter></ac:structured-macro>'] } };
  const r = await lese({ page_id: P }, seiten, 'list_comments_on_page');
  assert(r.json.result, JSON.stringify(r.json));
  assert(r.json.result.includes('Gr' + ue + ss + 'e & Dank'), r.json.result);
  assert(r.json.result.includes('[Eingebetteter Jira-Vorgang AB-7: Inhalt hier nicht enthalten, mit Jira get_issue abrufen]'), r.json.result);
  assert(!/&uuml;|&amp;/.test(r.json.result) && !MARKEN.test(r.json.result), 'Entity oder Marke uebrig');
});

test('14. nichts verschwindet still: unbekannte Makros und Elemente behalten ihren Namen', async () => {
  const st = '<ac:structured-macro ac:name="frei-erfunden-a" />'
    + '<ac:structured-macro ac:name="frei-erfunden-b"><ac:parameter ac:name="x">param</ac:parameter><ac:rich-text-body><p>Koerper B</p></ac:rich-text-body></ac:structured-macro>'
    + '<ac:structured-macro ac:name="frei-erfunden-c"><ac:plain-text-body><![CDATA[Klartext C]]></ac:plain-text-body></ac:structured-macro>'
    + '<p>Vor <ri:frei-element ri:value="Wert" /> nach</p><ac:neues-element>Inhalt N</ac:neues-element><ac:leer-element />'
    + '<ac:layout><ac:layout-section ac:type="single"><ac:layout-cell><p>In der Zelle</p></ac:layout-cell></ac:layout-section></ac:layout>'
    + '<ac:structured-macro ac:name="toc" /><ac:structured-macro ac:name="anchor"><ac:parameter ac:name="">a1</ac:parameter></ac:structured-macro>'
    + '<ac:structured-macro ac:name="note"><ac:rich-text-body><p>Notiz</p></ac:rich-text-body></ac:structured-macro><ac:structured-macro ac:name="note" />';
  const r = await lese({ page_id: P }, { [P]: { storage: st } });
  assert(r.body === '[Makro frei-erfunden-a: Inhalt hier nicht enthalten]\n[Makro frei-erfunden-b]\nKoerper B\n[Makro frei-erfunden-c]\nKlartext C\n'
    + 'Vor [Element ri:frei-element Wert: Inhalt hier nicht enthalten] nach\n[Element ac:neues-element] Inhalt N[Element ac:leer-element: Inhalt hier nicht enthalten]\nIn der Zelle\nNotiz', JSON.stringify(r.body));
  assert(/Eingebettete Inhalte fehlen hier: 3 \(Makro frei-erfunden-a, Element ri:frei-element, Element ac:leer-element\)/.test(r.erste), r.erste);
  assert(!/param|a1/.test(r.body), 'Parameter von Makros steht im Text');
});

test('15. Entities westeuropaeischer Sprachen und numerische, unbekannte bleiben stehen', async () => {
  const st = '<p>&uuml;&ouml;&auml;&szlig;&Auml;&Ouml;&Uuml; &euro;&ndash;&mdash;&hellip;&bdquo;x&ldquo;&nbsp;y &#228;&#xE4;&#xe4; &eacute;&ccedil; &foo; &amp;lt;</p>';
  const r = await lese({ page_id: P }, { [P]: { storage: st } });
  const z = String.fromCharCode;
  const erwartet = ue + oe + ae + ss + z(196) + z(214) + z(220) + ' ' + z(8364) + z(8211) + z(8212) + z(8230) + z(8222) + 'x' + z(8220) + ' y ' + ae + ae + ae + ' ' + z(233) + z(231) + ' &foo; &lt;';
  assert(r.body === erwartet, JSON.stringify(r.body) + ' statt ' + JSON.stringify(erwartet));
});

test('16. Seitenadresse und Teile zusammen: beides in der ersten Zeile', async () => {
  const r = await lese({ page_id: 'https://' + SITE + '/wiki/spaces/AB/pages/0' + P + '/Muster', part: '2' }, LANG);
  assert(r.erste.startsWith('GEKUERZT: Lesetext Teil 2 von 3') && r.erste.endsWith(' Seitenadresse aufgeloest zu Seite ' + P + '.'), r.erste);
});

test('17. Links: ohne Text Seitentitel, Person, Anhang; viele Links nur intern mit Adresse', async () => {
  const st = '<p><ac:link><ri:page ri:content-title="Reise &amp; Kosten" /></ac:link> und <ac:link><ri:user ri:account-id="x1" /></ac:link> und '
    + '<ac:link><ri:attachment ri:filename="a.pdf" /></ac:link> und <ac:link><ri:page ri:content-title="Ziel" /><ac:plain-text-link-body><![CDATA[eigener Text]]></ac:plain-text-link-body></ac:link></p>';
  const r = await lese({ page_id: P }, { [P]: { storage: st } });
  assert(r.body === '"Reise & Kosten" und @Person und [Anhang a.pdf] und eigener Text', JSON.stringify(r.body));
  const viele = Array.from({ length: 101 }, (_, i) => '<a href="https://extern.example.com/' + i + '">E' + i + '</a>').join(' ')
    + ' <a href="https://' + SITE + '/wiki/spaces/AB/pages/1000000002">Intern</a>';
  const r2 = await lese({ page_id: P }, { [P]: { storage: '<p>' + viele + '</p>' } });
  assert(r2.body.includes('Intern (https://' + SITE + '/wiki/spaces/AB/pages/1000000002)'), 'interner Link ohne Adresse');
  assert(!r2.body.includes('(https://extern.example.com/'), 'externe Adressen trotz vieler Links');
  const wenige = await lese({ page_id: P }, { [P]: { storage: '<p><a href="https://extern.example.com/1">E1</a></p>' } });
  assert(wenige.body === 'E1 (https://extern.example.com/1)', wenige.body);
});

test('18. Titel von Kaesten bleiben als eigene Zeile, auch ohne Inhalt; uebrige Parameter fallen weg', async () => {
  // Confluence zeigt den Titel eines Info-, Hinweis-, Warn-, Tipp-, Panel- oder Code-Kastens fett ueber dem Inhalt.
  // Bis zur Nachbesserung vom 16.11.2026 fiel er still weg, ein Kasten nur mit Titel verschwand ganz.
  const M = (n, inner) => '<ac:structured-macro ac:name="' + n + '">' + inner + '</ac:structured-macro>';
  const T = t => '<ac:parameter ac:name="title">' + t + '</ac:parameter>';
  const RT = b => '<ac:rich-text-body>' + b + '</ac:rich-text-body>';
  const faelle = [
    ['Warnkasten nur mit Titel', '<p>A</p>' + M('warning', T('Achtung: Server am 30.11. aus')) + '<p>B</p>', 'A\n[Warnung] Achtung: Server am 30.11. aus\nB'],
    ['Info mit Titel und Inhalt', M('info', '<ac:parameter ac:name="icon">true</ac:parameter>' + T('Wichtig: Frist 30.11.') + RT('<p>Inhalt</p>')), '[Info] Wichtig: Frist 30.11.\nInhalt'],
    ['Panel mit Titel', M('panel', '<ac:parameter ac:name="bgColor">#DEEBFF</ac:parameter>' + T('Ansprechpartner') + RT('<p>Team AB</p>')), '[Kasten] Ansprechpartner\nTeam AB'],
    ['Code mit Titel', M('code', '<ac:parameter ac:name="language">pascal</ac:parameter>' + T('beispiel.sql') + '<ac:plain-text-body><![CDATA[select 1;]]></ac:plain-text-body>'), '[Code] beispiel.sql\nselect 1;'],
    ['Hinweis und Tipp, Titel mit Entities', M('note', T('Notiz') + RT('<p>n</p>')) + M('tip', T('Tipp &amp; Trick &lt;neu&gt;') + RT('<p>t</p>')), '[Hinweis] Notiz\nn\n[Tipp] Tipp & Trick <neu>\nt'],
    ['Aufklapp-Bereich ohne Inhalt mit Titel', '<p>A</p>' + M('expand', T('Mehr')) + '<p>B</p>', 'A\n[+] Mehr\nB'],
    ['verschachtelt', M('panel', T('Aussen') + RT(M('info', T('Innen') + RT('<p>x</p>')))), '[Kasten] Aussen\n[Info] Innen\nx'],
    ['ohne Titel wie bisher', M('info', RT('<p>nur Inhalt</p>')) + '<p>A</p>' + M('info', '') + M('panel', T('')) + '<p>B</p>', 'nur Inhalt\nA\nB'],
  ];
  for (const [name, storage, erwartet] of faelle) {
    const r = await lese({ page_id: P }, { [P]: { storage } });
    assert(r.body === erwartet, name + ': ' + JSON.stringify(r.body) + ' statt ' + JSON.stringify(erwartet));
    assert(r.erste === 'Lesetext vollstaendig (' + erwartet.length + ' Zeichen).', name + ': ' + r.erste);
  }
  // der Titel kommt nur aus den eigenen Parametern, nicht aus dem Inhalt
  const fremd = await lese({ page_id: P }, { [P]: { storage: M('info', RT('<ac:macro ac:name="alt"><ac:parameter ac:name="title">Innen</ac:parameter></ac:macro><p>y</p>')) } });
  assert(!/\[Info\]/.test(fremd.body), 'Titel aus dem Inhalt: ' + JSON.stringify(fremd.body));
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
