'use strict';
// Tests fuer Confluence 1.10.0 (16.11.2026): page_id und parent_id duerfen eine Seiten-ID, eine
// Seitenadresse dieser Installation oder ein Kurzlink mit /wiki/x/ sein. Vorher scheiterte ein
// eingefuegter Kurzlink mit 400, und das Modell fragte die Person nach der technischen ID.
// Nackte Kurzlink-Schluessel (ohne /x/) werden abgewiesen, weil ein Bereichsschluessel sonst als
// Seite gelesen wuerde; fremde Hosts ebenso. Nur erfundene Werte.
// Aufruf: node templates/confluence/test/seiten-id.test.js
const fs = require('fs');
const path = require('path');

const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow.json'), 'utf8'));
const code = wf.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const logic = new AsyncFunction('$input', 'helpers', code);
const SITE = 'example.atlassian.net';
const V2 = 'https://' + SITE + '/wiki/api/v2';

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

// Kurzlink-Schluessel wie Confluence ihn bildet: ID als 8 Byte little endian, base64,
// / wird -, + wird _, hinten = und A weg.
function schluesselVon(id) {
  const n = Number(id);
  const buf = Buffer.alloc(8);
  buf.writeUInt32LE(n % 4294967296, 0);
  buf.writeUInt32LE(Math.floor(n / 4294967296), 4);
  return buf.toString('base64').replace(/=+$/, '').replace(/A+$/, '').replace(/\//g, '-').replace(/\+/g, '_');
}

function fehler404() { const e = new Error('Request failed with status code 404'); e.statusCode = 404; return e; }

// seiten: id -> { tinyui } ; jede andere Atlassian-Adresse wirft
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
    const m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/(pages|blogposts)\/(\d+)(\?body-format=storage)?$/);
    if (method === 'GET' && m) {
      const s = seiten[m[2]];
      if (!s || (s.blog ? 'blogposts' : 'pages') !== m[1]) throw fehler404();
      const links = { webui: '/spaces/AB/pages/' + m[2] + '/Muster' };
      if (s.tinyui !== undefined) links.tinyui = s.tinyui;
      return { id: m[2], title: 'Musterseite ' + m[2], spaceId: '33001', version: { number: 4 }, body: { storage: { value: '<p>Inhalt ' + m[2] + '</p>' } }, _links: links };
    }
    if (method === 'POST' && url === V2 + '/pages') {
      const b = JSON.parse(req.body);
      return { id: '1000000099', title: b.title, _links: { webui: '/spaces/AB/pages/1000000099' } };
    }
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, log };
}
async function run(werkzeug, roh, seiten) {
  const m = makeHelpers(seiten || {});
  const out = await logic({ first: () => ({ json: eingabe(werkzeug, roh) }) }, m.helpers);
  return { json: out[0].json, log: m.log };
}
const ersteZeile = t => String(t).split('\n')[0];

const cases = [];
function test(n, f) { cases.push({ name: n, fn: f }); }
function assert(c, m) { if (!c) throw new Error(m); }

test('1. Seiten-ID als Zahl bleibt, kein zusaetzlicher Aufruf', async () => {
  const { json, log } = await run('get_page', { page_id: '1000000042' }, { 1000000042: {} });
  assert(json.result, JSON.stringify(json));
  assert(log.length === 1 && log[0] === 'GET ' + V2 + '/pages/1000000042?body-format=storage', log.join(' | '));
  assert(!/aufgeloest/.test(ersteZeile(json.result)), ersteZeile(json.result));
});

test('2. fuehrende Null wird normiert; 0, 00 und zu grosse Zahl abgewiesen ohne Aufruf', async () => {
  const r = await run('get_page', { page_id: '01000000042' }, { 1000000042: {} });
  assert(r.json.result, JSON.stringify(r.json));
  assert(r.log[0] === 'GET ' + V2 + '/pages/1000000042?body-format=storage', r.log.join(' | '));
  for (const roh of ['0', '00', '9007199254740993', '12345678901234567890']) {
    const { json, log } = await run('get_page', { page_id: roh });
    assert(json.error && json.error.includes('page_id "' + roh.slice(0, 20) + '" ist keine gueltige Seiten-ID. Nichts wurde ausgefuehrt.'), roh + ': ' + JSON.stringify(json));
    assert(log.length === 0, roh + ': Aufruf trotz Fehler: ' + log.join(' | '));
  }
});

test('3. Seitenadressen mit und ohne https://, viewpage.action, edit-v2, Blog mit Datum', async () => {
  const faelle = [
    ['https://' + SITE + '/wiki/spaces/AB/pages/1000000042/Musterseite', '1000000042'],
    [SITE + '/wiki/spaces/AB/pages/1000000042/Musterseite', '1000000042'],
    ['https://' + SITE + '/wiki/pages/viewpage.action?pageId=01000000042', '1000000042'],
    ['https://' + SITE + '/wiki/spaces/AB/pages/edit-v2/1000000042', '1000000042'],
    ['https://' + SITE + '/wiki/spaces/AB/pages/1000000042/Musterseite?focusedCommentId=7#comment-7', '1000000042'],
    ['/wiki/spaces/AB/pages/1000000042', '1000000042'],
    ['<https://' + SITE + '/wiki/spaces/AB/pages/1000000042>', '1000000042'],
    ['https://' + SITE.toUpperCase() + '/wiki/spaces/AB/pages/1000000042', '1000000042'],
  ];
  for (const [roh, id] of faelle) {
    const { json, log } = await run('get_page', { page_id: roh }, { [id]: {} });
    assert(json.result, roh + ': ' + JSON.stringify(json));
    assert(log.length === 1 && log[0] === 'GET ' + V2 + '/pages/' + id + '?body-format=storage', roh + ': ' + log.join(' | '));
    assert(ersteZeile(json.result).endsWith(' Seitenadresse aufgeloest zu Seite ' + id + '.'), roh + ': ' + ersteZeile(json.result));
  }
  const blog = 'https://' + SITE + '/wiki/spaces/AB/blog/2026/10/12/1300000001/Mustermeldung';
  const { json, log } = await run('get_page', { page_id: blog }, { 1300000001: { blog: true } });
  assert(json.result && /\[Blogpost id: 1300000001\]/.test(json.result), JSON.stringify(json));
  assert(log[log.length - 1] === 'GET ' + V2 + '/blogposts/1300000001?body-format=storage', log.join(' | '));
  assert(/Seitenadresse aufgeloest zu Seite 1300000001\./.test(ersteZeile(json.result)), ersteZeile(json.result));
});

test('4. Kurzlink /wiki/x/: genau ein Pruefabruf; tinyui passt: aufgeloest, sonst Fehler ohne weiteren Aufruf', async () => {
  const id = '1000000042', k = schluesselVon(id);
  const gut = await run('get_page', { page_id: 'https://' + SITE + '/wiki/x/' + k }, { [id]: { tinyui: '/x/' + k } });
  assert(gut.json.result, JSON.stringify(gut.json));
  assert(gut.log.length === 2 && gut.log[0] === 'GET ' + V2 + '/pages/' + id && gut.log[1] === 'GET ' + V2 + '/pages/' + id + '?body-format=storage', gut.log.join(' | '));
  assert(ersteZeile(gut.json.result).endsWith(' Kurzlink ' + k + ' aufgeloest zu Seite ' + id + ' (geprueft).'), ersteZeile(gut.json.result));
  const relativ = await run('get_page', { page_id: '/wiki/x/' + k }, { [id]: { tinyui: 'https://' + SITE + '/wiki/x/' + k + '/' } });
  assert(relativ.json.result, 'relative Adresse: ' + JSON.stringify(relativ.json));
  for (const tiny of ['/x/AbCdEf', undefined]) {
    const { json, log } = await run('get_page', { page_id: 'https://' + SITE + '/wiki/x/' + k }, { [id]: { tinyui: tiny } });
    assert(json.error && json.error.includes('Der Kurzlink /wiki/x/' + k + ' liess sich nicht sicher aufloesen'), String(tiny) + ': ' + JSON.stringify(json));
    assert(json.error.endsWith('Nichts wurde ausgefuehrt.'), json.error);
    assert(log.length === 1 && log[0] === 'GET ' + V2 + '/pages/' + id, String(tiny) + ': ' + log.join(' | '));
  }
  const weg = await run('get_page', { page_id: '/wiki/x/' + k }, {});
  assert(weg.json.error && /liess sich nicht sicher aufloesen/.test(weg.json.error), 'Seite fehlt: ' + JSON.stringify(weg.json));
});

test('5. Rundlauf: 30 zufaellige IDs bis 2^40 (mit - und _ im Schluessel) werden richtig gelesen', async () => {
  // fester Startwert, 32-Bit-Kongruenzgenerator: jeder Lauf prueft dieselben IDs
  let x = 20261116;
  const zufall = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
  const ids = [];
  let mitMinus = false, mitUnter = false;
  for (let versuch = 0; ids.length < 30 || !mitMinus || !mitUnter; versuch++) {
    if (versuch > 5000) throw new Error('kein Schluessel mit - oder _ gefunden');
    const id = String(1 + Math.floor((zufall() * 1048576 + zufall()) * 1048576) % 1099511627776);
    const k = schluesselVon(id);
    const neuMinus = k.includes('-') && !mitMinus, neuUnter = k.includes('_') && !mitUnter;
    // die letzten Plaetze nur fuer Schluessel mit einem noch fehlenden Zeichen
    if (ids.length >= 28 && (!mitMinus || !mitUnter) && !neuMinus && !neuUnter) continue;
    if (k.includes('-')) mitMinus = true;
    if (k.includes('_')) mitUnter = true;
    ids.push(id);
  }
  assert(ids.some(i => schluesselVon(i).includes('-')) && ids.some(i => schluesselVon(i).includes('_')), 'Stichprobe ohne - oder _');
  for (const id of ids) {
    const k = schluesselVon(id);
    const { json, log } = await run('get_page', { page_id: '/wiki/x/' + k }, { [id]: { tinyui: '/x/' + k } });
    assert(json.result, id + ' (' + k + '): ' + JSON.stringify(json));
    assert(log[0] === 'GET ' + V2 + '/pages/' + id, id + ' (' + k + ') las ' + log[0]);
  }
});

test('6. nackte Schluessel bei get_page und update_page abgewiesen, ohne jeden Atlassian-Aufruf', async () => {
  for (const roh of ['AB12', schluesselVon('1000000042'), 'Ab-c', 'CDXY']) {
    for (const werkzeug of ['get_page', 'update_page']) {
      const { json, log } = await run(werkzeug, { page_id: roh, body: '<p>Neu</p>' });
      assert(json.error, werkzeug + ' ' + roh + ': ' + JSON.stringify(json));
      assert(json.error === 'Confluence ' + werkzeug + ': page_id "' + roh + '" ist keine Seiten-ID. Ein Kurzlink braucht die ganze Adresse mit /wiki/x/ (Link kopieren in Confluence). Ist es ein Bereichsschluessel: list_pages_in_space mit space_key. Nichts wurde ausgefuehrt.', json.error);
      assert(log.length === 0, werkzeug + ' ' + roh + ': ' + log.join(' | '));
    }
  }
});

test('7. Titel, Freigabelink, fremder Host, Bereichsadresse, Adresse im Satz: abgewiesen ohne Aufruf', async () => {
  const faelle = [
    ['Feedback', 'page_id "Feedback" ist keine Seiten-ID, keine Confluence-Seitenadresse und kein Kurzlink. Bei unbekannter ID: search_pages oder get_page_by_title. Nichts wurde ausgefuehrt.'],
    ['https://' + SITE + '/wiki/external/MDAyNjc4', 'Das ist ein oeffentlicher Freigabelink (/wiki/external/). Daraus laesst sich keine Seite bestimmen. Bitte den normalen Seitenlink oder den Seitentitel nennen. Nichts wurde ausgefuehrt.'],
    ['https://andere.atlassian.net/wiki/x/' + schluesselVon('1000000042'), 'Die Adresse gehoert zu andere.atlassian.net, dieses Werkzeug arbeitet nur mit ' + SITE + '. Nichts wurde ausgefuehrt.'],
    ['andere.atlassian.net/wiki/x/' + schluesselVon('1000000042'), 'Die Adresse gehoert zu andere.atlassian.net, dieses Werkzeug arbeitet nur mit ' + SITE + '. Nichts wurde ausgefuehrt.'],
    ['andere.atlassian.net/wiki/spaces/AB/pages/1000000042', 'Die Adresse gehoert zu andere.atlassian.net, dieses Werkzeug arbeitet nur mit ' + SITE + '. Nichts wurde ausgefuehrt.'],
    ['wiki.example.org/spaces/AB/pages/1000000042', 'Die Adresse gehoert zu wiki.example.org, dieses Werkzeug arbeitet nur mit ' + SITE + '. Nichts wurde ausgefuehrt.'],
    ['https://' + SITE + '/wiki/spaces/AB/overview', 'Das ist die Adresse eines Bereichs, keiner Seite. Fuer die Seiten darin: list_pages_in_space. Nichts wurde ausgefuehrt.'],
    ['https://' + SITE + '/wiki/spaces/AB', 'Das ist die Adresse eines Bereichs, keiner Seite. Fuer die Seiten darin: list_pages_in_space. Nichts wurde ausgefuehrt.'],
    ['Siehe https://andere.atlassian.net/wiki/spaces/AB/pages/1000000042', 'ist keine Seiten-ID, keine Confluence-Seitenadresse und kein Kurzlink'],
  ];
  for (const [roh, erwartet] of faelle) {
    const { json, log } = await run('get_page', { page_id: roh });
    assert(json.error && json.error.startsWith('Confluence get_page: ') && json.error.includes(erwartet), roh + ': ' + JSON.stringify(json));
    assert(log.length === 0, roh + ': ' + log.join(' | '));
  }
});

test('8. parent_id als Adresse bei create_page wird aufgeloest und normiert', async () => {
  const roh = 'https://' + SITE + '/wiki/spaces/AB/pages/01000000077/Elternseite';
  const { json, log } = await run('create_page', { space_id: '33001', title: 'Neue Seite', body: '<p>Hallo</p>', parent_id: roh });
  assert(json.result && /Page created/.test(json.result), JSON.stringify(json));
  const post = log.find(l => l.startsWith('POST '));
  assert(post === 'POST ' + V2 + '/pages', log.join(' | '));
  assert(log.length === 1, 'nur der POST: ' + log.join(' | '));
  const k = schluesselVon('1000000077');
  const m = makeHelpers({ 1000000077: { tinyui: '/x/' + k } });
  const out = await logic({ first: () => ({ json: eingabe('create_page', { space_id: '33001', title: 'T', body: '<p>x</p>', parent_id: '/wiki/x/' + k }) }) }, m.helpers);
  assert(out[0].json.result, JSON.stringify(out[0].json));
  assert(m.log[0] === 'GET ' + V2 + '/pages/1000000077' && m.log[1] === 'POST ' + V2 + '/pages', m.log.join(' | '));
});

test('8b. parent_id: Nutzlast traegt die normierte ID', async () => {
  let gesendet = null;
  const helpers = { httpRequest: async (req) => {
    const url = String(req.url);
    if (url.includes('/rest/v1/template_credentials')) return [
      { cred_key: 'atlassian_email', cred_value: 'b@example.com' }, { cred_key: 'atlassian_api_token', cred_value: 't' },
      { cred_key: 'atlassian_site', cred_value: SITE }];
    if (req.method === 'POST' && url === V2 + '/pages') { gesendet = JSON.parse(req.body); return { id: '1000000099', title: gesendet.title }; }
    throw new Error('unerwarteter Aufruf: ' + url);
  } };
  await logic({ first: () => ({ json: eingabe('create_page', { space_id: '33001', title: 'T', body: '<p>x</p>', parent_id: SITE + '/wiki/pages/viewpage.action?pageId=0001000000077' }) }) }, helpers);
  assert(gesendet && gesendet.parentId === '1000000077', JSON.stringify(gesendet));
});

test('9. Zahl als page_id (nicht als Text) und leeres Feld', async () => {
  const { json } = await run('get_page', { page_id: 1000000042 }, { 1000000042: {} });
  assert(json.result, JSON.stringify(json));
  const leer = await run('get_page', { page_id: '' });
  assert(leer.json.error === 'Parameter "page_id" is required.', JSON.stringify(leer.json));
  assert(leer.log.length === 0, leer.log.join(' | '));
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
