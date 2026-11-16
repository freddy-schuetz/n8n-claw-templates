'use strict';
// Tests fuer Confluence 1.10.0 (16.11.2026): list_spaces liest alle Bereiche ueber _links.next
// (vorher nur die ersten 100, dazu nach 5.000 Zeichen gekuerzt, und die Liste galt als
// vollstaendig), zeigt ohne Filter nur Team-Bereiche und nennt persoenliche Bereiche nur gezielt:
// mit query ab 3 Zeichen und hoechstens 10 Treffern, sonst nur ihre Zahl. Die erste Zeile sagt,
// ob die Liste vollstaendig ist. Nur erfundene Werte.
// Aufruf: node templates/confluence/test/bereiche.test.js
const { eingabe, aufruf, laeufer, assert, ersteZeile, STRICHE } = require('./eingabe');

const SITE = 'example.atlassian.net';
const V2 = 'https://' + SITE + '/wiki/api/v2';
const ue = String.fromCharCode(252);
const ERSTE = V2 + '/spaces?limit=250&sort=key';
const REGELN = '{"persoenliche_bereiche":"sperren","loeschen":"aus","geschuetzte_seiten":{"1000000001":["append_to_page"]}}';

function team(i, extra) { return Object.assign({ id: String(33000 + i), key: 'AB' + i, name: 'Teambereich ' + i, type: i % 2 ? 'global' : 'collaboration', status: 'current' }, extra || {}); }
function person(i, extra) { return Object.assign({ id: String(44000 + i), key: '~5b' + (100000 + i), name: 'Person Beispiel ' + i, type: 'personal', status: 'current' }, extra || {}); }

// seiten: Bereiche je Abruf. Jede Seite ausser der letzten (oder jede mit opt.immerWeiter) traegt
// _links.next; opt.next(j) baut den Link fuer Seite j; opt.fehlerBei: diese Seite wirft.
function makeHelpers(seiten, opt) {
  opt = opt || {};
  const log = [];
  const next = opt.next || (j => '/wiki/api/v2/spaces?cursor=s' + j + '&limit=250&sort=key');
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
    let i = -1;
    if (url === ERSTE) i = 0;
    else {
      for (let j = 1; j < seiten.length; j++) if (opt.adresseVon ? opt.adresseVon(j) === url : url === 'https://' + SITE + next(j)) i = j;
    }
    if (method === 'GET' && i >= 0) {
      if (opt.fehlerBei === i) { const e = new Error('Request failed with status code 503'); e.statusCode = 503; throw e; }
      const r = { results: seiten[i], _links: {} };
      if (i + 1 < seiten.length || opt.immerWeiter) r._links.next = next(i + 1);
      return r;
    }
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, log };
}
async function run(roh, seiten, opt) {
  const m = makeHelpers(seiten, opt);
  const json = await aufruf(opt && opt.eingabe ? opt.eingabe : eingabe('list_spaces', roh), m.helpers);
  return { json, log: m.log, out: json.result || '', erste: ersteZeile(json.result || json.error) };
}
const zeilen = out => out.split('\n').filter(z => z.startsWith('  ['));

// 262 Bereiche: 150 Team-Bereiche und 112 persoenliche, gemischt auf zwei Abrufe
function bestand() {
  const alle = [];
  for (let i = 0; i < 150; i++) alle.push(team(i));
  for (let i = 0; i < 112; i++) alle.push(person(i));
  alle.sort((a, b) => (a.key < b.key ? -1 : 1));
  return [alle.slice(0, 250), alle.slice(250)];
}
const PERSON_NAMEN = /Person Beispiel|~5b1/;

const { test, start } = laeufer();

test('1. 262 Bereiche auf zwei Abrufen: beide gelesen, nur Team-Bereiche gezeigt, kein persoenlicher Name', async () => {
  const r = await run({}, bestand());
  assert(r.json.result, JSON.stringify(r.json));
  assert(r.log.length === 2 && r.log[0] === 'GET ' + ERSTE && r.log[1] === 'GET https://' + SITE + '/wiki/api/v2/spaces?cursor=s1&limit=250&sort=key', r.log.join(' | '));
  assert(r.erste === 'Bereiche vollstaendig gelesen: 262 (150 Team-Bereiche, 112 persoenliche). Gezeigt: die 150 Team-Bereiche. '
    + 'Persoenliche Bereiche nur gezielt: list_spaces mit type personal und query (mindestens 3 Zeichen eines Namens).', r.erste);
  assert(zeilen(r.out).length === 150, 'Zeilen: ' + zeilen(r.out).length);
  assert(!PERSON_NAMEN.test(r.out), 'persoenlicher Bereich in der Ausgabe');
  assert(!/GEKAPPT/.test(r.out), 'GEKAPPT ohne Grund');
});

test('2. type alle ohne query: wie die Vorgabe, kein Name eines persoenlichen Bereichs (K15)', async () => {
  for (const typ of ['alle', 'all', 'ALLE', 'team', '']) {
    const r = await run({ type: typ }, bestand());
    assert(r.erste.startsWith('Bereiche vollstaendig gelesen: 262 (150 Team-Bereiche, 112 persoenliche). Gezeigt: die 150 Team-Bereiche.'), typ + ': ' + r.erste);
    assert(!PERSON_NAMEN.test(r.out) && zeilen(r.out).length === 150, typ + ': persoenlicher Bereich oder falsche Zahl');
  }
});

test('3. type personal: ohne query nur die Zahl; query zu kurz; Umlaut in beide Richtungen; 11 Treffer nur Zahl', async () => {
  const ohne = await run({ type: 'personal' }, bestand());
  assert(ohne.erste === 'Es gibt 112 persoenliche Bereiche. Namen zeige ich nur mit query (mindestens 3 Zeichen eines Namens oder Schluessels), damit nicht die Bereiche aller Personen in der Antwort stehen.', ohne.erste);
  assert(!PERSON_NAMEN.test(ohne.out) && zeilen(ohne.out).length === 0, 'Namen ohne query');
  for (const typ of ['personal', 'persoenlich', 'pers' + String.fromCharCode(246) + 'nlich', 'alle']) {
    const kurz = await run({ type: typ, query: 'Gr' }, bestand());
    assert(kurz.json.error === 'Confluence list_spaces: query "Gr" ist fuer persoenliche Bereiche zu kurz (mindestens 3 Zeichen). Nichts wurde gezeigt.', typ + ': ' + JSON.stringify(kurz.json));
    assert(kurz.log.length === 0, typ + ': Abruf trotz zu kurzer query: ' + kurz.log.join(' | '));
  }
  const b = bestand();
  b[1].push(person(500, { name: 'Erika Gr' + ue + 'nmuster', key: '~gm500' }), person(501, { name: 'Hans Gruenmuster', key: '~gm501' }));
  const r1 = await run({ type: 'personal', query: 'gruenmuster' }, b);
  assert(r1.erste === 'Bereiche vollstaendig gelesen: 264. Gezeigt: 2 persoenliche Bereiche mit "gruenmuster" in Name oder Schluessel.', r1.erste);
  assert(r1.out.includes('  [44500] ~gm500: Erika Gr' + ue + 'nmuster (persoenlich)') && r1.out.includes('  [44501] ~gm501: Hans Gruenmuster (persoenlich)'), r1.out);
  const r2 = await run({ type: 'personal', query: 'GR' + String.fromCharCode(220) + 'NMUSTER' }, b);
  assert(zeilen(r2.out).length === 2, 'Umlaut in der query: ' + r2.out);
  const r3 = await run({ type: 'personal', query: 'Beispiel 10' }, bestand());
  // Person Beispiel 10, 100 bis 109: 11 Treffer
  assert(r3.erste === 'Bereiche vollstaendig gelesen: 262. Zu viele persoenliche Bereiche passen zu "Beispiel 10" (11). Bitte genauer eingrenzen (Nachname oder ganzer Name).', r3.erste);
  assert(!PERSON_NAMEN.test(r3.out) && zeilen(r3.out).length === 0, 'Namen trotz 11 Treffern');
  const b10 = bestand();
  for (let i = 0; i < 10; i++) b10[1].push(person(800 + i, { name: 'Zehnerprobe ' + i }));
  const r4 = await run({ type: 'personal', query: 'zehnerprobe' }, b10);
  assert(zeilen(r4.out).length === 10 && r4.erste === 'Bereiche vollstaendig gelesen: 272. Gezeigt: 10 persoenliche Bereiche mit "zehnerprobe" in Name oder Schluessel.', '10 Treffer: ' + r4.erste);
});

test('4. query als Objekt (n8n ohne eigenes Feld) gilt als nicht gesetzt; type xyz ist ein Fehler ohne Abruf', async () => {
  const e = eingabe('list_spaces', {});
  e.query = { foo: 'bar' };
  e.type = '';
  const r = await run(null, bestand(), { eingabe: e });
  assert(r.erste.startsWith('Bereiche vollstaendig gelesen: 262 (150 Team-Bereiche, 112 persoenliche). Gezeigt: die 150 Team-Bereiche.'), r.erste);
  const e2 = eingabe('list_spaces', { type: 'personal' });
  e2.query = { query: 'Beispiel 1' };
  const r2 = await run(null, bestand(), { eingabe: e2 });
  assert(r2.erste.startsWith('Es gibt 112 persoenliche Bereiche.'), r2.erste);
  const f = await run({ type: 'xyz' }, bestand());
  assert(f.json.error === 'Confluence list_spaces: type muss leer, personal oder alle sein, war: xyz.', JSON.stringify(f.json));
  assert(f.log.length === 0, f.log.join(' | '));
});

test('5. Fehler beim zweiten Abruf: Teilliste, erste Zeile GEKAPPT mit Grund; Fehler beim ersten: error', async () => {
  const r = await run({}, bestand(), { fehlerBei: 1 });
  assert(r.erste === 'GEKAPPT: Lesen nach 250 Bereichen gescheitert (Request failed with status code 503). Die Liste ist nicht vollstaendig.', r.erste);
  assert(r.out.split('\n')[1].startsWith('Bereiche gelesen: 250 ('), r.out.split('\n')[1]);
  assert(!/vollstaendig gelesen/.test(r.out), 'vollstaendig trotz Fehler');
  const f = await run({}, bestand(), { fehlerBei: 0 });
  assert(f.json.error && f.json.error.startsWith('Confluence list_spaces failed: '), JSON.stringify(f.json));
});

test('6. 21 Abrufe mit next: Abbruch nach 20, erste Zeile GEKAPPT, Zahlen als Untergrenze', async () => {
  const seiten = [];
  for (let s = 0; s < 21; s++) seiten.push(Array.from({ length: 250 }, (_, i) => team(s * 250 + i, { name: 'T' + (s * 250 + i) })));
  const r = await run({}, seiten);
  assert(r.log.length === 20, 'Abrufe: ' + r.log.length);
  assert(r.erste.startsWith('GEKAPPT: Bereiche nur teilweise gelesen (Abbruch nach 5000), die Zahlen sind Untergrenzen.'), r.erste);
  assert(r.out.split('\n')[1].startsWith('Bereiche gelesen: 5000 (5000 Team-Bereiche, 0 persoenliche)'), r.out.split('\n')[1]);
  const p = await run({ type: 'personal' }, seiten);
  assert(p.out.split('\n')[1].startsWith('Es gibt mindestens 0 persoenliche Bereiche.'), p.out.split('\n')[1]);
  // genau 20 Abrufe, der letzte ohne next: vollstaendig
  const r20 = await run({}, seiten.slice(0, 20));
  assert(r20.log.length === 20 && r20.erste.startsWith('GEKAPPT: wegen der Laenge') && /Bereiche vollstaendig gelesen: 5000/.test(r20.out), r20.erste);
});

test('7. Ausgabe ueber 12.000 Zeichen: am Zeilenende gekappt, erste Zeile nennt die sichtbare Zahl', async () => {
  const lang = 'Ein sehr langer Name fuer einen Teambereich mit vielen Woertern, damit die Liste die Grenze sicher ueberschreitet';
  const alle = Array.from({ length: 300 }, (_, i) => team(i, { name: lang + ' ' + i }));
  const r = await run({}, [alle.slice(0, 250), alle.slice(250)]);
  const z = zeilen(r.out);
  const m = r.erste.match(/^GEKAPPT: wegen der Laenge gezeigt (\d+) von 300 passenden Bereichen\. Mit query eingrenzen\.$/);
  assert(m, r.erste);
  assert(Number(m[1]) === z.length && z.length < 300 && z.length > 50, 'gezeigt ' + m[1] + ', sichtbar ' + z.length);
  assert(r.out.split('\n')[1].startsWith('Bereiche vollstaendig gelesen: 300 (300 Team-Bereiche, 0 persoenliche). Passend: die 300 Team-Bereiche.'), r.out.split('\n')[1]);
  const liste = r.out.split('\n').slice(2).join('\n');
  assert(liste.length <= 12000 && liste.endsWith(')\n'), 'Liste ' + liste.length + ' Zeichen, Ende: ' + JSON.stringify(liste.slice(-20)));
  assert(z.every(x => /^  \[\d+\] AB\d+: .+ \(Team\)$/.test(x)), 'Zeile abgeschnitten');
});

test('8. Zeilen ohne Gedankenstrich; archiviert, Wissensbasis, Team, persoenlich', async () => {
  const alle = [team(1, { status: 'archived' }), team(2, { type: 'knowledge_base' }), team(3, { type: 'onboarding' }),
    person(4, { name: 'Lena Mustermann' }), team(5, { type: 'knowledge_base', status: 'archived' })];
  const r = await run({}, [alle]);
  assert(r.out.includes('  [33001] AB1: Teambereich 1 (Team, archiviert)'), r.out);
  assert(r.out.includes('  [33002] AB2: Teambereich 2 (Wissensbasis)'), r.out);
  assert(r.out.includes('  [33003] AB3: Teambereich 3 (Team)'), r.out);
  assert(r.out.includes('  [33005] AB5: Teambereich 5 (Wissensbasis, archiviert)'), r.out);
  assert(!STRICHE.test(r.out), 'Gedankenstrich in der Ausgabe');
  const p = await run({ type: 'alle', query: 'Mustermann' }, [alle]);
  assert(p.out.includes('  [44004] ~5b100004: Lena Mustermann (persoenlich)') && !STRICHE.test(p.out), p.out);
});

test('9. Hinweis auf die Sperre nur mit Datenzeile und nur, wenn persoenliche Bereiche gezeigt werden', async () => {
  const mit = await run({ type: 'personal', query: 'Beispiel 111' }, bestand(), { regeln: REGELN });
  assert(zeilen(mit.out).length === 1 && / Hinweis: In persoenlichen Bereichen schreibt der Assistent bei dieser Installation nicht\.$/.test(mit.erste), mit.erste);
  const ohne = await run({ type: 'personal', query: 'Beispiel 111' }, bestand());
  assert(zeilen(ohne.out).length === 1, ohne.erste);
  assert(!/Hinweis/.test(ohne.out), ohne.erste);
  const team1 = await run({ query: 'Teambereich 7' }, bestand(), { regeln: REGELN });
  assert(!/Hinweis/.test(team1.out), team1.erste);
  const kaputt = await run({}, bestand(), { regeln: '{kein json' });
  assert(kaputt.json.result && kaputt.erste.startsWith('Bereiche vollstaendig gelesen: 262'), 'Lesen trotz kaputter Zeile: ' + JSON.stringify(kaputt.json).slice(0, 200));
});

test('10. query fuer Team-Bereiche: Treffer im Namen oder Schluessel, keine persoenlichen; nichts passend', async () => {
  const r = await run({ query: 'teambereich 14' }, bestand());
  // Teambereich 14 und 140 bis 149
  assert(r.erste === 'Bereiche vollstaendig gelesen: 262. Gezeigt: 11 Team-Bereiche mit "teambereich 14" in Name oder Schluessel.', r.erste);
  const k = await run({ query: 'ab149' }, bestand());
  assert(k.erste === 'Bereiche vollstaendig gelesen: 262. Gezeigt: 1 Team-Bereich mit "ab149" in Name oder Schluessel.' && zeilen(k.out).length === 1, k.erste);
  const p = await run({ query: 'Beispiel 7' }, bestand());
  assert(p.erste.startsWith('Kein Bereich passt zu "Beispiel 7" (gesucht in 262 Bereichen, Typ: Team). Tipp: kuerzerer Namensteil, oder type alle.'), p.erste);
  assert(!PERSON_NAMEN.test(p.out), 'persoenlicher Bereich bei type team');
  const n = await run({ type: 'alle', query: 'xyz' }, bestand());
  assert(n.erste === 'Kein Bereich passt zu "xyz" (gesucht in 262 Bereichen, Typ: alle). Tipp: kuerzerer Namensteil.', n.erste);
});

test('11. type alle mit query: Team und hoechstens 10 persoenliche; mehr als 10 nur die Zahl', async () => {
  const b = bestand();
  b[1].push(person(600, { name: 'Marketing Person' }));
  const r = await run({ type: 'alle', query: 'marketing' }, [b[0], b[1].concat([team(700, { name: 'Marketing' })])]);
  assert(r.erste === 'Bereiche vollstaendig gelesen: 264. Gezeigt: 1 Team-Bereich und 1 persoenlicher Bereich mit "marketing" in Name oder Schluessel.', r.erste);
  const v = await run({ type: 'alle', query: 'beispiel 10' }, [b[0], b[1].concat([team(701, { name: 'Beispiel 10 Team' })])]);
  assert(v.erste === 'Bereiche vollstaendig gelesen: 264. Gezeigt: 1 Team-Bereich mit "beispiel 10" in Name oder Schluessel. '
    + 'Zu viele persoenliche Bereiche passen zu "beispiel 10" (11). Bitte genauer eingrenzen (Nachname oder ganzer Name).', v.erste);
  assert(zeilen(v.out).length === 1 && !PERSON_NAMEN.test(v.out), v.out);
});

test('12. Weiterblaettern: relativ ohne /wiki und absolut auf demselben Host; fremder Host wird nicht gerufen', async () => {
  const b = bestand();
  const ohneWiki = await run({}, b, { next: j => '/api/v2/spaces?cursor=s' + j + '&limit=250&sort=key', adresseVon: j => V2 + '/spaces?cursor=s' + j + '&limit=250&sort=key' });
  assert(ohneWiki.log.length === 2 && ohneWiki.erste.startsWith('Bereiche vollstaendig gelesen: 262'), ohneWiki.log.join(' | '));
  const absolut = await run({}, b, { next: j => 'https://' + SITE + '/wiki/api/v2/spaces?cursor=s' + j + '&limit=250&sort=key', adresseVon: j => V2 + '/spaces?cursor=s' + j + '&limit=250&sort=key' });
  assert(absolut.log.length === 2 && absolut.erste.startsWith('Bereiche vollstaendig gelesen: 262'), absolut.log.join(' | '));
  const fremd = await run({}, b, { next: j => 'https://andere.example.org/wiki/api/v2/spaces?cursor=s' + j, adresseVon: () => 'nie' });
  assert(fremd.log.length === 1, fremd.log.join(' | '));
  assert(fremd.erste === 'GEKAPPT: Lesen nach 250 Bereichen gescheitert (Weiterblaettern zeigte auf eine fremde Adresse). Die Liste ist nicht vollstaendig.', fremd.erste);
});

test('13. persoenlich auch ueber den Schluessel mit ~, ohne Namen in der Vorgabe', async () => {
  const r = await run({}, [[team(1), { id: '55001', key: '~altperson', name: 'Alte Person Musterfrau', type: 'global', status: 'current' }]]);
  assert(r.erste.startsWith('Bereiche vollstaendig gelesen: 2 (1 Team-Bereiche, 1 persoenliche).'), r.erste);
  assert(!/Musterfrau|~altperson/.test(r.out), r.out);
});

start();
