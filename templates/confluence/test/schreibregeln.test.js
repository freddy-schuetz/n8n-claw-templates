'use strict';
// Tests fuer Confluence 1.10.0 (16.11.2026): Schreibregeln je Installation aus der Datenzeile
// template_credentials.schreibregeln. Geschuetzte Seiten (in jeder Schreibweise der Seiten-ID),
// gesperrte persoenliche Bereiche (auch ueber die Elternseite), abgeschaltetes Loeschen. Ohne
// Datenzeile verhaelt sich die Vorlage wie 1.9.0 (kein zusaetzlicher Abruf); eine unlesbare Zeile
// sperrt jedes Schreiben, Lesen laeuft weiter. Die Pruefung des Bereichs sitzt nach dem
// Seitenabruf und vor der Versionspruefung (K08). Nur erfundene Werte.
// Aufruf: node templates/confluence/test/schreibregeln.test.js
const { WF, eingabe, aufruf, laeufer, assert, ersteZeile, STRICHE } = require('./eingabe');

const SITE = 'example.atlassian.net';
const V2 = 'https://' + SITE + '/wiki/api/v2';
const V1 = 'https://' + SITE + '/wiki/rest/api';
const REGELN = '{"persoenliche_bereiche":"sperren","loeschen":"aus","geschuetzte_seiten":{"1000000001":["append_to_page"],"1000000002":[],"1000000003":[]}}';
const REGELN_LOESCHEN = REGELN.replace('"loeschen":"aus"', '"loeschen":"erlaubt"');
const TABELLE = '<p>Eintraege</p><table><tbody><tr><th>Datum</th><th>Text</th></tr><tr><td>01.11.</td><td>x</td></tr></tbody></table>';
const SCHREIBWERKZEUGE = ['create_page', 'update_page', 'replace_in_page', 'append_to_page', 'delete_page', 'add_comment_to_page', 'add_label_to_page'];

// Seiten: id -> { space, echteId, blog }; Bereiche: id -> Bereich oder 'fehler'
const SEITEN = {
  1000000001: { space: '33001' }, 1000000002: { space: '33001' }, 1000000003: { space: '33001' },
  1000000042: { space: '33001' }, 1000000043: { space: '33002' }, 1000000050: { space: '44001' },
  1000000051: { space: '44002' }, 1000000060: { space: '55001' }, 1000000061: { space: '' },
};
const BEREICHE = {
  33001: { id: '33001', key: 'AB', name: 'Team AB', type: 'global' },
  33002: { id: '33002', key: 'CD', name: 'Team CD', type: 'collaboration' },
  33003: { id: '33003', key: 'KB', name: 'Wissen', type: 'knowledge_base' },
  44001: { id: '44001', key: '~5b44001', name: 'Erika Musterperson', type: 'personal' },
  44002: { id: '44002', key: '~abc', name: 'Alte Musterperson', type: 'global' },
  55001: 'fehler',
};
function fehler(code) { const e = new Error('Request failed with status code ' + code); e.statusCode = code; return e; }
// Kurzlink-Schluessel wie Confluence ihn bildet (siehe seiten-id.test.js)
function schluesselVon(id) {
  const n = Number(id), buf = Buffer.alloc(8);
  buf.writeUInt32LE(n % 4294967296, 0);
  buf.writeUInt32LE(Math.floor(n / 4294967296), 4);
  return buf.toString('base64').replace(/=+$/, '').replace(/A+$/, '').replace(/\//g, '-').replace(/\+/g, '_');
}

function makeHelpers(opt) {
  opt = opt || {};
  const seiten = Object.assign({}, SEITEN, opt.seiten || {});
  const log = [];
  async function httpRequest(req) {
    const url = String(req.url);
    const method = (req.method || 'GET').toUpperCase();
    if (url.includes('/rest/v1/template_credentials')) {
      const c = [{ cred_key: 'atlassian_email', cred_value: 'b@example.com' }, { cred_key: 'atlassian_api_token', cred_value: 't' },
        { cred_key: 'atlassian_site', cred_value: SITE }];
      if (opt.regeln !== undefined) c.push({ cred_key: 'schreibregeln', cred_value: opt.regeln });
      return c;
    }
    log.push(method + ' ' + url);
    let m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/(pages|blogposts)\/(\d+)(\?body-format=storage)?$/);
    if (method === 'GET' && m) {
      const s = seiten[m[2]];
      if (!s || (s.blog ? 'blogposts' : 'pages') !== m[1]) throw fehler(404);
      const d = { id: s.echteId || m[2], title: 'Musterseite ' + m[2], spaceId: s.space, version: { number: 4 }, _links: { webui: '/spaces/AB/pages/' + m[2], tinyui: '/x/' + schluesselVon(m[2]) } };
      if (m[3]) d.body = { storage: { value: TABELLE } };
      return d;
    }
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/(pages|blogposts)\?id=(\d+)&limit=1$/);
    if (method === 'GET' && m) {
      const s = seiten[m[2]];
      return { results: s && (s.blog ? 'blogposts' : 'pages') === m[1] ? [{ id: m[2] }] : [] };
    }
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/spaces\/(\w+)$/);
    if (method === 'GET' && m) {
      const b = BEREICHE[m[1]];
      if (b === 'fehler') throw fehler(503);
      if (!b) throw fehler(404);
      return b;
    }
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/spaces\?keys=([^&]+)&limit=1$/);
    if (method === 'GET' && m) return { results: Object.values(BEREICHE).filter(b => b.key === decodeURIComponent(m[1])) };
    if (method === 'GET' && url === V2 + '/spaces?limit=250&sort=key') return { results: Object.values(BEREICHE).filter(b => typeof b === 'object'), _links: {} };
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/(pages|blogposts)\/(\d+)$/);
    if (method === 'PUT' && m) { const b = JSON.parse(req.body); return { id: m[2], title: b.title, version: b.version, _links: { webui: '/spaces/AB/pages/' + m[2] } }; }
    if (method === 'DELETE' && m) return {};
    if (method === 'POST' && (url === V2 + '/pages' || url === V2 + '/blogposts')) { const b = JSON.parse(req.body); return { id: '1000000099', title: b.title, _links: { webui: '/spaces/AB/pages/1000000099' } }; }
    if (method === 'POST' && url === V2 + '/footer-comments') return { id: '900' };
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/rest\/api\/content\/(\d+)\/label$/);
    if (method === 'POST' && m) return {};
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, log };
}
async function run(werkzeug, roh, opt) {
  const m = makeHelpers(opt);
  const json = await aufruf(opt && opt.eingabe ? opt.eingabe : eingabe(werkzeug, roh), m.helpers);
  return { json, log: m.log, text: json.error || json.result || '', erste: ersteZeile(json.result || json.error) };
}
const schreibt = log => log.filter(l => /^(PUT|POST|DELETE) /.test(l));
const SEITE = id => 'GET ' + V2 + '/pages/' + id + '?body-format=storage';
const SEITE_KURZ = id => 'GET ' + V2 + '/pages/' + id;
const BEREICH = id => 'GET ' + V2 + '/spaces/' + id;
const GESCHUETZT = id => 'Seite ' + id + ' ist bei dieser Installation schreibgeschuetzt';
// Ein gueltiger Aufruf je Schreibwerkzeug auf eine Seite (create_page: als Elternseite)
function aufrufFuer(werkzeug, id) {
  return {
    create_page: { space_id: '33001', title: 'Neue Seite', body: '<p>Hallo</p>', parent_id: id },
    update_page: { page_id: id, body: '<p>Neu</p>' },
    replace_in_page: { page_id: id, find: '<td>x</td>', replace: '<td>y</td>' },
    append_to_page: { page_id: id, cells: '["02.11.","Probe"]' },
    delete_page: { page_id: id },
    add_comment_to_page: { page_id: id, text: 'Hallo' },
    add_label_to_page: { page_id: id, label: 'probe' },
  }[werkzeug];
}

const { test, start } = laeufer();

test('1. ohne Datenzeile: alles wie 1.9.0, kein Bereichsabruf, auch persoenliche Bereiche und Loeschen', async () => {
  const c = await run('create_page', { space_id: '44001', title: 'T', body: '<p>x</p>' });
  assert(c.json.result && c.log.length === 1 && c.log[0] === 'POST ' + V2 + '/pages', c.log.join(' | '));
  const d = await run('delete_page', { page_id: '1000000002' });
  assert(d.json.result && /deleted/.test(d.json.result), JSON.stringify(d.json));
  assert(d.log.join(' | ') === 'GET ' + V2 + '/pages?id=1000000002&limit=1 | DELETE ' + V2 + '/pages/1000000002', d.log.join(' | '));
  for (const w of SCHREIBWERKZEUGE) {
    for (const id of ['1000000002', '1000000050']) {
      const r = await run(w, aufrufFuer(w, id));
      assert(r.json.result, w + ' ' + id + ': ' + JSON.stringify(r.json));
      assert(schreibt(r.log).length === 1, w + ' ' + id + ': ' + r.log.join(' | '));
      assert(!r.log.some(l => l.includes('/spaces/')), w + ' ' + id + ': Bereichsabruf ohne Datenzeile: ' + r.log.join(' | '));
    }
  }
});

test('2. geschuetzte Seite in jeder Schreibweise gesperrt, ohne jeden Atlassian-Aufruf', async () => {
  const formen = ['1000000002', '01000000002', ' 1000000002 ', '001000000002',
    'https://' + SITE + '/wiki/pages/viewpage.action?pageId=01000000002',
    SITE + '/wiki/spaces/AB/pages/1000000002/Titel', 'https://' + SITE.toUpperCase() + '/wiki/spaces/AB/pages/edit-v2/01000000002',
    '<https://' + SITE + '/wiki/spaces/AB/pages/1000000002>'];
  for (const w of ['update_page', 'replace_in_page', 'append_to_page', 'add_comment_to_page', 'add_label_to_page']) {
    for (const f of formen) {
      const r = await run(w, Object.assign(aufrufFuer(w, f)), { regeln: REGELN_LOESCHEN });
      assert(r.json.error === 'Confluence ' + w + ': ' + GESCHUETZT('1000000002') + '. Nichts wurde geschrieben. Diese Seite pflegt der Betreiber.', w + ' ' + JSON.stringify(f) + ': ' + JSON.stringify(r.json));
      assert(r.log.length === 0, w + ' ' + f + ': ' + r.log.join(' | '));
    }
  }
  const d = await run('delete_page', { page_id: '01000000002' }, { regeln: REGELN_LOESCHEN });
  assert(d.json.error && d.json.error.includes(GESCHUETZT('1000000002')) && d.log.length === 0, JSON.stringify(d.json));
  const zahl = await run('update_page', null, { regeln: REGELN, eingabe: Object.assign(eingabe('update_page', { body: '<p>x</p>' }), { page_id: 1000000002 }) });
  assert(zahl.json.error && zahl.json.error.includes(GESCHUETZT('1000000002')) && zahl.log.length === 0, 'Zahl als page_id: ' + JSON.stringify(zahl.json));
  for (const eltern of ['01000000003', 'https://' + SITE + '/wiki/spaces/AB/pages/1000000003/Eltern']) {
    const c = await run('create_page', { space_id: '33001', title: 'T', body: '<p>x</p>', parent_id: eltern }, { regeln: REGELN });
    assert(c.json.error === 'Confluence create_page: ' + GESCHUETZT('1000000003') + ', auch als Elternseite. Nichts wurde geschrieben. Diese Seite pflegt der Betreiber.', JSON.stringify(c.json));
    assert(c.log.length === 0, c.log.join(' | '));
  }
});

test('2b. Kurzlink auf eine geschuetzte Seite: nur der Pruefabruf, dann gesperrt', async () => {
  const k = schluesselVon('1000000002');
  for (const w of ['update_page', 'replace_in_page', 'append_to_page']) {
    const r = await run(w, aufrufFuer(w, 'https://' + SITE + '/wiki/x/' + k), { regeln: REGELN });
    assert(r.json.error && r.json.error.includes(GESCHUETZT('1000000002')), w + ': ' + JSON.stringify(r.json));
    assert(r.log.length === 1 && r.log[0] === SEITE_KURZ('1000000002'), w + ': ' + r.log.join(' | '));
  }
});

test('2c. Anhaengen an die erlaubte Seite laeuft (genau ein PUT), alles andere dort ist gesperrt', async () => {
  const a = await run('append_to_page', { page_id: '01000000001', cells: '["02.11.","Probe"]' }, { regeln: REGELN });
  assert(a.json.result && /appended/.test(a.json.result), JSON.stringify(a.json));
  assert(a.log.join(' | ') === [SEITE('1000000001'), BEREICH('33001'), 'PUT ' + V2 + '/pages/1000000001'].join(' | '), a.log.join(' | '));
  for (const w of ['update_page', 'replace_in_page', 'add_comment_to_page', 'add_label_to_page']) {
    const r = await run(w, aufrufFuer(w, '1000000001'), { regeln: REGELN_LOESCHEN });
    assert(r.json.error === 'Confluence ' + w + ': ' + GESCHUETZT('1000000001') + ' (erlaubt ist dort nur: append_to_page). Nichts wurde geschrieben. Diese Seite pflegt der Betreiber.', w + ': ' + JSON.stringify(r.json));
    assert(r.log.length === 0, w + ': ' + r.log.join(' | '));
  }
  const b = await run('append_to_page', { page_id: '1000000002', cells: '["x"]' }, { regeln: REGELN });
  assert(b.json.error && b.json.error.includes(GESCHUETZT('1000000002')) && b.log.length === 0, JSON.stringify(b.json));
});

test('3. replace_in_page auf geschuetzter Seite mit leerem find: schreibgeschuetzt (Sperre vor Parameterpruefung)', async () => {
  const r = await run('replace_in_page', { page_id: '1000000002', find: '', replace: '' }, { regeln: REGELN });
  assert(r.json.error && r.json.error.includes(GESCHUETZT('1000000002')), JSON.stringify(r.json));
  assert(r.log.length === 0, r.log.join(' | '));
});

test('4. Loeschen aus: Probe, 0 und eine normale Seite, jeweils abgeschaltet und ohne Aufruf', async () => {
  for (const id of ['Probe', '0', '1000000042', 'https://andere.example.org/x']) {
    const r = await run('delete_page', { page_id: id }, { regeln: REGELN });
    assert(r.json.error === 'Confluence delete_page: Loeschen ist bei dieser Installation abgeschaltet. Nichts wurde geloescht. Die Person kann die Seite selbst in Confluence loeschen (sie landet dann im Papierkorb des Bereichs).', id + ': ' + JSON.stringify(r.json));
    assert(r.log.length === 0, id + ': ' + r.log.join(' | '));
  }
  const ohne = await run('delete_page', { page_id: 'Probe' });
  assert(ohne.json.error && /keine Seiten-ID/.test(ohne.json.error) && ohne.log.length === 0, 'ohne Zeile: ' + JSON.stringify(ohne.json));
});

test('5. create_page: persoenlicher Bereich (Typ oder ~) gesperrt; Team, Zusammenarbeit, Wissensbasis erlaubt; leerer Titel', async () => {
  for (const sp of ['44001', '44002']) {
    const r = await run('create_page', { space_id: sp, title: 'T', body: '<p>x</p>' }, { regeln: REGELN });
    assert(r.json.error && r.json.error.includes(' ist ein persoenlicher Bereich. In persoenlichen Bereichen legt der Assistent bei dieser Installation nichts an und aendert nichts'), sp + ': ' + JSON.stringify(r.json));
    assert(r.log.join(' | ') === BEREICH(sp) && schreibt(r.log).length === 0, sp + ': ' + r.log.join(' | '));
  }
  const p = await run('create_page', { space_id: '44001', title: 'T', body: '<p>x</p>' }, { regeln: REGELN });
  assert(p.json.error.startsWith('Confluence create_page: Bereich ~5b44001 (Erika Musterperson) ist ein persoenlicher Bereich.'), p.json.error);
  assert(p.json.error.endsWith('eine nur fuer sie lesbare Seite kann er nicht zusagen.'), p.json.error);
  for (const sp of ['33001', '33002', '33003']) {
    const r = await run('create_page', { space_id: sp, title: 'T', body: '<p>x</p>' }, { regeln: REGELN });
    assert(r.json.result && r.log.join(' | ') === BEREICH(sp) + ' | POST ' + V2 + '/pages', sp + ': ' + r.log.join(' | '));
  }
  const leer = await run('create_page', { space_id: '33001', title: '', body: '' }, { regeln: REGELN });
  assert(leer.json.error === 'Parameter "title" is required.', JSON.stringify(leer.json));
  assert(leer.log.join(' | ') === BEREICH('33001'), leer.log.join(' | '));
  const schl = await run('create_page', { space_key: 'CD', space_id: '', title: 'T', body: '<p>x</p>' }, { regeln: REGELN });
  assert(schl.json.result && schl.log.join(' | ') === 'GET ' + V2 + '/spaces?keys=CD&limit=1 | ' + BEREICH('33002') + ' | POST ' + V2 + '/pages', schl.log.join(' | '));
  const pk = await run('create_page', { space_key: '~abc', space_id: '', title: 'T', body: '<p>x</p>' }, { regeln: REGELN });
  assert(pk.json.error && pk.json.error.includes('persoenlicher Bereich') && schreibt(pk.log).length === 0, 'space_key eines persoenlichen Bereichs: ' + JSON.stringify(pk.json));
});

test('6. Seite in einem persoenlichen Bereich: jedes Schreibwerkzeug abgewiesen nach dem Seitenabruf', async () => {
  for (const id of ['1000000050', '1000000051']) {
    const sp = SEITEN[id].space;
    for (const w of ['update_page', 'replace_in_page', 'append_to_page']) {
      const r = await run(w, aufrufFuer(w, id), { regeln: REGELN });
      assert(r.json.error && r.json.error.startsWith('Confluence ' + w + ': Bereich ') && r.json.error.includes('ist ein persoenlicher Bereich'), w + ' ' + id + ': ' + JSON.stringify(r.json));
      assert(r.log.join(' | ') === SEITE(id) + ' | ' + BEREICH(sp), w + ' ' + id + ': ' + r.log.join(' | '));
    }
    const d = await run('delete_page', { page_id: id }, { regeln: REGELN_LOESCHEN });
    assert(d.json.error && d.json.error.includes('ist ein persoenlicher Bereich'), 'delete ' + id + ': ' + JSON.stringify(d.json));
    assert(d.log.join(' | ') === 'GET ' + V2 + '/pages?id=' + id + '&limit=1 | ' + SEITE_KURZ(id) + ' | ' + BEREICH(sp), d.log.join(' | '));
    const k = await run('add_comment_to_page', { page_id: id, text: 'x' }, { regeln: REGELN });
    assert(k.json.error && k.json.error.includes('ist ein persoenlicher Bereich') && schreibt(k.log).length === 0, 'comment ' + id + ': ' + k.log.join(' | '));
    const l = await run('add_label_to_page', { page_id: id, label: 'x' }, { regeln: REGELN });
    assert(l.json.error && l.json.error.includes('ist ein persoenlicher Bereich') && l.log.join(' | ') === SEITE_KURZ(id) + ' | ' + BEREICH(sp), 'label ' + id + ': ' + l.log.join(' | '));
  }
  // Team-Seite: Loeschen (erlaubt), Kommentar und Label laufen nach der Pruefung
  const d = await run('delete_page', { page_id: '1000000042' }, { regeln: REGELN_LOESCHEN });
  assert(d.json.result && d.log.slice(-1)[0] === 'DELETE ' + V2 + '/pages/1000000042' && d.log.includes(BEREICH('33001')), d.log.join(' | '));
  const k = await run('add_comment_to_page', { page_id: '1000000042', text: 'x' }, { regeln: REGELN });
  assert(k.json.result && schreibt(k.log).length === 1, k.log.join(' | '));
  const l = await run('add_label_to_page', { page_id: '1000000042', label: 'x' }, { regeln: REGELN });
  assert(l.json.result && l.log.join(' | ') === SEITE_KURZ('1000000042') + ' | ' + BEREICH('33001') + ' | POST ' + V1 + '/content/1000000042/label', l.log.join(' | '));
});

test('7. Reihenfolge (K08): Seitenabruf, Bereichsabruf, dann Versionskonflikt; expected_version 0 schreibt nie', async () => {
  const faelle = {
    append_to_page: { page_id: '1000000042', cells: '["02.11.","Probe"]', expected_version: '0' },
    replace_in_page: { page_id: '1000000042', find: 'x', replace: 'y', expected_version: '0' },
    update_page: { page_id: '1000000042', body: '<p>Neu</p>', expected_version: '0' },
  };
  for (const [w, a] of Object.entries(faelle)) {
    const r = await run(w, a, { regeln: REGELN });
    assert(r.log.join(' | ') === SEITE('1000000042') + ' | ' + BEREICH('33001'), w + ': ' + r.log.join(' | '));
    assert(r.json.error && r.json.error.startsWith('Version conflict on page 1000000042: you expected v0, current is v4.') && r.json.error.includes('NOTHING was written'), w + ': ' + JSON.stringify(r.json));
    const ohne = await run(w, a);
    assert(schreibt(ohne.log).length === 0 && /Version conflict/.test(ohne.json.error), w + ' ohne Zeile: ' + ohne.log.join(' | '));
  }
});

test('8. Gegenprobe nach dem Abruf: die geholte Seite ist eine geschuetzte, kein PUT', async () => {
  const seiten = { 1000000042: { space: '33001', echteId: '1000000002' } };
  for (const w of ['update_page', 'replace_in_page', 'append_to_page']) {
    const r = await run(w, aufrufFuer(w, '1000000042'), { regeln: REGELN, seiten });
    assert(r.json.error && r.json.error.includes(GESCHUETZT('1000000002')), w + ': ' + JSON.stringify(r.json));
    assert(r.log.join(' | ') === SEITE('1000000042'), w + ': ' + r.log.join(' | '));
  }
  const d = await run('delete_page', { page_id: '1000000042' }, { regeln: REGELN_LOESCHEN, seiten });
  assert(d.json.error && d.json.error.includes(GESCHUETZT('1000000002')) && schreibt(d.log).length === 0, JSON.stringify(d.json));
  const nurSchutz = '{"geschuetzte_seiten":{"1000000002":[]}}';
  const u = await run('update_page', aufrufFuer('update_page', '1000000042'), { regeln: nurSchutz, seiten });
  assert(u.json.error && u.json.error.includes(GESCHUETZT('1000000002')) && u.log.join(' | ') === SEITE('1000000042'), 'nur Schutzliste: ' + u.log.join(' | '));
});

test('9. Bereich nicht pruefbar: nichts geschrieben, Grund genannt', async () => {
  const a = await run('append_to_page', { page_id: '1000000060', cells: '["x"]' }, { regeln: REGELN });
  assert(a.json.error === 'Confluence append_to_page: Der Bereich 55001 liess sich nicht pruefen (Request failed with status code 503). Aus Vorsicht wurde nichts geschrieben; spaeter noch einmal versuchen.', JSON.stringify(a.json));
  assert(schreibt(a.log).length === 0, a.log.join(' | '));
  const c = await run('create_page', { space_id: '99999', title: 'T', body: '<p>x</p>' }, { regeln: REGELN });
  assert(c.json.error && c.json.error.includes('Der Bereich 99999 liess sich nicht pruefen (Request failed with status code 404)') && schreibt(c.log).length === 0, JSON.stringify(c.json));
  const o = await run('update_page', aufrufFuer('update_page', '1000000061'), { regeln: REGELN });
  assert(o.json.error && o.json.error.includes('liess sich nicht pruefen (keine Bereichskennung)') && schreibt(o.log).length === 0, JSON.stringify(o.json));
});

test('10. unlesbare Datenzeile: jedes Schreibwerkzeug abgewiesen ohne Aufruf; get_page und list_spaces laufen', async () => {
  const kaputt = ['{kein json', '{"persoenliche_bereich":"sperren"}', '{"persoenliche_bereiche":"ja"}', '{"loeschen":"nein"}',
    '{"geschuetzte_seiten":{"Feedback":[]}}', '{"geschuetzte_seiten":{"1000000002":["loeschen"]}}', '{"geschuetzte_seiten":{"1000000002":"append_to_page"}}',
    '{"geschuetzte_seiten":[]}', '[]', '"sperren"', '', 'null', '{"geschuetzte_seiten":{"1000000002":[],"01000000002":["append_to_page"]}}',
    '{"geschuetzte_seiten":{"0":[]}}'];
  for (const zeile of kaputt) {
    for (const w of SCHREIBWERKZEUGE) {
      const r = await run(w, aufrufFuer(w, '1000000042'), { regeln: zeile });
      assert(r.json.error && r.json.error.startsWith('Confluence ' + w + ': Die Schreibregeln dieser Installation (template_credentials, schreibregeln) sind nicht lesbar (')
        && r.json.error.endsWith('). Aus Vorsicht wurde nichts geschrieben. Bitte dem Betreiber melden.'), JSON.stringify(zeile) + ' ' + w + ': ' + JSON.stringify(r.json));
      assert(r.log.length === 0, JSON.stringify(zeile) + ' ' + w + ': ' + r.log.join(' | '));
    }
    const g = await run('get_page', { page_id: '1000000042' }, { regeln: zeile });
    assert(g.json.result, JSON.stringify(zeile) + ' get_page: ' + JSON.stringify(g.json));
    const s = await run('list_spaces', {}, { regeln: zeile });
    assert(s.json.result, JSON.stringify(zeile) + ' list_spaces: ' + JSON.stringify(s.json));
  }
  // gueltige Zeilen (auch leere Regeln) sperren nichts Unerwartetes
  for (const zeile of ['{}', '{"geschuetzte_seiten":{}}', '{"persoenliche_bereiche":"erlaubt","loeschen":"erlaubt"}']) {
    const r = await run('update_page', aufrufFuer('update_page', '1000000050'), { regeln: zeile });
    assert(r.json.result && r.log.length === 2, JSON.stringify(zeile) + ': ' + r.log.join(' | '));
  }
});

test('11. ein Bereichsabruf je Bereich und Lauf (Elternseite im selben Bereich)', async () => {
  const r = await run('create_page', { space_id: '33001', title: 'T', body: '<p>x</p>', parent_id: '1000000042' }, { regeln: REGELN });
  assert(r.json.result, JSON.stringify(r.json));
  assert(r.log.join(' | ') === BEREICH('33001') + ' | ' + SEITE_KURZ('1000000042') + ' | POST ' + V2 + '/pages', r.log.join(' | '));
});

test('12. create_page: der Bereich der Elternseite zaehlt mit (persoenlich, nicht pruefbar, Blogbeitrag ohne Elternseite)', async () => {
  for (const eltern of ['1000000050', 'https://' + SITE + '/wiki/spaces/AB/pages/01000000050/Eltern', '1000000051']) {
    const r = await run('create_page', { space_id: '33001', title: 'T', body: '<p>x</p>', parent_id: eltern }, { regeln: REGELN });
    assert(r.json.error && r.json.error.includes('ist ein persoenlicher Bereich') && schreibt(r.log).length === 0, eltern + ': ' + JSON.stringify(r.json) + ' ' + r.log.join(' | '));
  }
  const weg = await run('create_page', { space_id: '33001', title: 'T', body: '<p>x</p>', parent_id: '1000000077' }, { regeln: REGELN });
  assert(weg.json.error && weg.json.error.startsWith('Confluence create_page: Die Elternseite 1000000077 liess sich nicht pruefen (') && schreibt(weg.log).length === 0, JSON.stringify(weg.json));
  const blog = await run('create_page', { space_id: '33001', title: 'T', body: '<p>x</p>', parent_id: '1000000050', content_type: 'blogpost' }, { regeln: REGELN });
  assert(blog.json.result && blog.log.join(' | ') === BEREICH('33001') + ' | POST ' + V2 + '/blogposts', 'Blogbeitrag: ' + blog.log.join(' | '));
});

test('13. nur einzelne Regeln: Loeschen aus sperrt keine Bereiche; nur Schutzliste fragt keinen Bereich ab', async () => {
  const nurLoeschen = '{"loeschen":"aus"}';
  const c = await run('create_page', { space_id: '44001', title: 'T', body: '<p>x</p>' }, { regeln: nurLoeschen });
  assert(c.json.result && c.log.length === 1, c.log.join(' | '));
  const u = await run('update_page', aufrufFuer('update_page', '1000000050'), { regeln: nurLoeschen });
  assert(u.json.result && !u.log.some(l => l.includes('/spaces/')), u.log.join(' | '));
  const nurSchutz = '{"geschuetzte_seiten":{"01000000002":[]}}';
  const s = await run('update_page', aufrufFuer('update_page', '1000000042'), { regeln: nurSchutz });
  assert(s.json.result && s.log.join(' | ') === SEITE('1000000042') + ' | PUT ' + V2 + '/pages/1000000042', s.log.join(' | '));
  const g = await run('update_page', aufrufFuer('update_page', '1000000002'), { regeln: nurSchutz });
  assert(g.json.error && g.json.error.includes(GESCHUETZT('1000000002')) && g.log.length === 0, JSON.stringify(g.json));
  const d = await run('delete_page', { page_id: '1000000042' }, { regeln: nurSchutz });
  assert(d.json.result && schreibt(d.log).length === 1, d.log.join(' | '));
});

test('14. mit aktiven Regeln: page_id oder parent_id als Objekt wird abgewiesen, ohne Aufruf', async () => {
  for (const [w, feld] of [['update_page', 'page_id'], ['create_page', 'parent_id'], ['add_label_to_page', 'page_id']]) {
    const e = eingabe(w, Object.assign({}, aufrufFuer(w, '1000000042'), { [feld]: '' }));
    e[feld] = ['1000000002'];
    const r = await run(w, null, { regeln: REGELN_LOESCHEN, eingabe: e });
    assert(r.json.error === 'Confluence ' + w + ': ' + feld + ' muss eine Seiten-ID, eine Seitenadresse oder ein Kurzlink sein. Nichts wurde ausgefuehrt.', w + ': ' + JSON.stringify(r.json));
    assert(r.log.length === 0, w + ': ' + r.log.join(' | '));
  }
});

test('15. jedes Schreibwerkzeug des Servers steht unter den Regeln; kein weiteres schreibendes Werkzeug', async () => {
  const namen = WF.server.nodes.filter(n => n.type === '@n8n/n8n-nodes-langchain.toolWorkflow').map(n => n.name);
  const schreibend = namen.filter(n => /(create|update|replace|append|delete|remove|add|move|set|archive|copy|restore|edit|write|upload)/.test(n));
  assert(JSON.stringify(schreibend.slice().sort()) === JSON.stringify(SCHREIBWERKZEUGE.slice().sort()), 'Schreibwerkzeuge: ' + schreibend.join(', '));
  for (const w of SCHREIBWERKZEUGE) {
    const r = await run(w, aufrufFuer(w, w === 'create_page' ? '1000000003' : '1000000002'), { regeln: REGELN_LOESCHEN });
    assert(r.json.error && r.json.error.includes(' ist bei dieser Installation schreibgeschuetzt') && r.log.length === 0, w + ': ' + JSON.stringify(r.json));
  }
});

test('16. Texte der Regeln ohne Gedankenstrich und ohne Umlaut', async () => {
  const texte = [
    (await run('delete_page', { page_id: 'x' }, { regeln: REGELN })).text,
    (await run('update_page', aufrufFuer('update_page', '1000000002'), { regeln: REGELN })).text,
    (await run('update_page', aufrufFuer('update_page', '1000000050'), { regeln: REGELN })).text,
    (await run('update_page', aufrufFuer('update_page', '1000000060'), { regeln: REGELN })).text,
    (await run('update_page', aufrufFuer('update_page', '1000000042'), { regeln: '{x' })).text,
  ];
  for (const t of texte) {
    assert(!STRICHE.test(t), 'Strich: ' + t);
    assert(![228, 246, 252, 223, 196, 214, 220].some(c => t.includes(String.fromCharCode(c))), 'Umlaut im Werkzeugtext: ' + t);
  }
});

start();
