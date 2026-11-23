'use strict';
// Tests fuer Confluence 1.10.1 (24.11.2026): search_pages mit Klartext sucht zuerst Seiten mit ALLEN Suchwoertern, ohne
// Fuellwoerter und ohne Satzzeichen am Rand; nur wenn keine passt, gelockert (zwei Woerter: eines davon; ab drei: alle bis
// auf eines, ueber die ersten 6) und so markiert; passt auch dann nichts, kommt eine leere Liste statt Rauschen. Echtes CQL
// (mit = oder ~) geht unveraendert durch. Vorher war jede Suche mit mehreren Woertern ein ODER ueber alle Woerter ueber zwei
// Zeichen, auch ueber "der" oder "und", und grosse Sammelseiten standen bei jeder Frage oben. Nur erfundene Werte.
// Aufruf: node templates/confluence/test/suche.test.js
const { eingabe, aufruf, laeufer, assert, ersteZeile, STRICHE } = require('./eingabe');

const SITE = 'example.atlassian.net';
const V1 = 'https://' + SITE + '/wiki/rest/api';
const TYP = 'type in (page, blogpost)';
const ue = String.fromCharCode(252);
const HINWEIS = ' Note: Confluence search index may lag on newly created pages; try list_pages_in_space as fallback, or repeat with order=newest if you are looking for recent content.';
const HINWEIS_DE = ' Hinweis: Der Suchindex von Confluence kann bei neuen Seiten nachhinken; dann list_pages_in_space nutzen oder mit order=newest wiederholen.';

function seite(i, titel) {
  return { id: String(1000000200 + i), title: titel || 'Treffer ' + i, type: 'page', _links: { webui: '/spaces/AB/pages/' + (1000000200 + i) } };
}
// antwort(cql) gibt die Treffer fuer eine CQL-Abfrage (ohne Sortierung) zurueck; opt.wirft: jede Suche wirft
function makeHelpers(antwort, opt) {
  opt = opt || {};
  const abfragen = [];
  async function httpRequest(req) {
    const url = String(req.url);
    const method = (req.method || 'GET').toUpperCase();
    if (url.includes('/rest/v1/template_credentials')) return [
      { cred_key: 'atlassian_email', cred_value: 'b@example.com' }, { cred_key: 'atlassian_api_token', cred_value: 't' },
      { cred_key: 'atlassian_site', cred_value: SITE }];
    if (method === 'GET' && url.startsWith(V1 + '/content/search?')) {
      const p = new URL(url).searchParams;
      abfragen.push({ cql: p.get('cql'), limit: p.get('limit') });
      if (opt.wirft) throw new Error('Request failed with status code 400');
      return { results: antwort(p.get('cql')) || [] };
    }
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, abfragen };
}
async function run(roh, antwort, opt) {
  const m = makeHelpers(antwort || (() => []), opt);
  const json = await aufruf(eingabe('search_pages', roh), m.helpers);
  return { json, abfragen: m.abfragen, cqls: m.abfragen.map(a => a.cql), out: json.result || '', erste: ersteZeile(json.result || json.error) };
}
const und = (...w) => TYP + ' AND ' + w.map(x => 'text ~ "' + x + '"').join(' AND ');
const zeilen = out => out.split('\n').filter(z => z.startsWith('  ['));

const { test, start } = laeufer();

test('ein Suchwort: text ~ "Wort", eine Abfrage, keine Kopfzeile', async () => {
  const r = await run({ query: 'Onboarding' }, () => [seite(1), seite(2)]);
  assert(r.cqls.length === 1 && r.cqls[0] === und('Onboarding'), JSON.stringify(r.cqls));
  assert(r.erste === 'Pages matched (2):', r.erste);
  assert(zeilen(r.out).length === 2 && r.out.includes('https://' + SITE + '/wiki/spaces/AB/pages/1000000201'), r.out);
});

test('zwei Woerter, Seiten mit beiden: nur die UND-Abfrage, Kopfzeile nennt die Woerter', async () => {
  const r = await run({ query: 'Budget Kampagne' }, () => [seite(1, 'Sommer-Kampagne 2026')]);
  assert(r.cqls.length === 1 && r.cqls[0] === und('Budget', 'Kampagne'), JSON.stringify(r.cqls));
  assert(r.erste === 'Suchwoerter (alle gefunden): Budget, Kampagne', r.erste);
  assert(r.out.split('\n')[1] === 'Pages matched (1):', r.out);
});

test('zwei Woerter, keine Seite mit beiden: gelockert mit ODER und so markiert', async () => {
  const locker = TYP + ' AND (text ~ "Leitfaden" OR text ~ "Pressearbeit")';
  const r = await run({ query: 'Leitfaden Pressearbeit' }, cql => (cql === locker ? [seite(3, 'Genderleitfaden')] : []));
  assert(r.cqls.length === 2 && r.cqls[0] === und('Leitfaden', 'Pressearbeit') && r.cqls[1] === locker, JSON.stringify(r.cqls));
  assert(r.erste === 'Keine Seite enthaelt alle Suchwoerter (Leitfaden, Pressearbeit). Gelockerte Suche, Seiten mit einem der beiden Woerter:', r.erste);
  assert(r.out.split('\n')[1] === 'Pages matched (1):' && zeilen(r.out).length === 1, r.out);
});

test('drei Woerter, keine Seite mit allen: gelockert alle bis auf eines', async () => {
  const locker = TYP + ' AND ((text ~ "Kampagne" AND text ~ "Instagram") OR (text ~ "Sommer" AND text ~ "Instagram") OR '
    + '(text ~ "Sommer" AND text ~ "Kampagne"))';
  const r = await run({ query: 'Sommer Kampagne Instagram' }, cql => (cql === locker ? [seite(4)] : []));
  assert(r.cqls.length === 2 && r.cqls[1] === locker, JSON.stringify(r.cqls));
  assert(r.erste === 'Keine Seite enthaelt alle Suchwoerter (Sommer, Kampagne, Instagram). Gelockerte Suche, Seiten mit allen Woertern '
    + 'ausser einem:', r.erste);
});

test('nichts passt: leere Liste statt Rauschen, genau zwei Abfragen, kein ODER ueber einzelne Woerter', async () => {
  const r = await run({ query: 'Sommer Kampagne Instagram' }, () => []);
  assert(r.cqls.length === 2, JSON.stringify(r.cqls));
  assert(!r.cqls.some(c => /text ~ "Sommer" OR text ~ "Kampagne"/.test(c)), JSON.stringify(r.cqls));
  assert(r.out === 'Keine Treffer: Keine Seite enthaelt alle Suchwoerter (Sommer, Kampagne, Instagram) oder alle ausser einem. Mit '
    + 'weniger oder anderen Woertern suchen.' + HINWEIS_DE, r.out);
  assert(!/Pages matched/.test(r.out), r.out);
});

test('zwei Woerter, nichts passt: keine Seite enthaelt eines der beiden', async () => {
  const r = await run({ query: 'Leitfaden Pressearbeit' }, () => []);
  assert(r.cqls.length === 2, JSON.stringify(r.cqls));
  assert(r.out === 'Keine Treffer: Keine Seite enthaelt eines der Suchwoerter (Leitfaden, Pressearbeit). Mit weniger oder anderen '
    + 'Woertern suchen.' + HINWEIS_DE, r.out);
});

test('Fuellwoerter fallen weg (der, f' + ue + 'r, und), auch mit Umlaut', async () => {
  let r = await run({ query: 'Protokoll der Sitzung' }, () => [seite(1)]);
  assert(r.cqls[0] === und('Protokoll', 'Sitzung'), JSON.stringify(r.cqls));
  r = await run({ query: 'Richtlinie f' + ue + 'r Social Media' }, () => [seite(1)]);
  assert(r.cqls[0] === und('Richtlinie', 'Social', 'Media'), JSON.stringify(r.cqls));
  r = await run({ query: 'Onboarding und Offboarding' }, () => [seite(1)]);
  assert(r.cqls[0] === und('Onboarding', 'Offboarding'), JSON.stringify(r.cqls));
  r = await run({ query: 'onboarding AND offboarding' }, () => [seite(1)]);
  assert(r.cqls[0] === und('onboarding', 'offboarding'), 'AND/OR als Woerter fallen weg: ' + JSON.stringify(r.cqls));
});

test('Frage als Suchtext: Fragewort, Hilfsverb und Fragezeichen fallen weg, ein Wort bleibt', async () => {
  const r = await run({ query: 'Wo ist der Leitfaden?' }, () => [seite(1)]);
  assert(r.cqls.length === 1 && r.cqls[0] === und('Leitfaden'), JSON.stringify(r.cqls));
  assert(r.erste === 'Pages matched (1):', r.erste);
});

test('Satzzeichen am Rand fallen weg, ein * am Ende bleibt als Platzhalter', async () => {
  const r = await run({ query: '(Leitfaden), Pressearb*?' }, () => [seite(1)]);
  assert(r.cqls[0] === und('Leitfaden', 'Pressearb*'), JSON.stringify(r.cqls));
});

test('kurze Fachwoerter wie KI bleiben, einzelne Zeichen fallen weg', async () => {
  const r = await run({ query: 'KI Leitfaden x' }, () => [seite(1)]);
  assert(r.cqls[0] === und('KI', 'Leitfaden'), JSON.stringify(r.cqls));
});

test('jedes Wort einmal, ohne Unterschied von Gross und Klein', async () => {
  const r = await run({ query: 'Kampagne kampagne Sommer' }, () => [seite(1)]);
  assert(r.cqls[0] === und('Kampagne', 'Sommer'), JSON.stringify(r.cqls));
});

test('Teil in Anfuehrungszeichen bleibt eine genaue Phrase, der Rest einzeln, alles mit UND', async () => {
  const r = await run({ query: '"Mal so"  Kampagne' }, () => [seite(1)]);
  assert(r.cqls.length === 1 && r.cqls[0] === TYP + ' AND text ~ "\\"Mal so\\"" AND text ~ "Kampagne"', JSON.stringify(r.cqls));
  assert(r.erste === 'Suchwoerter (alle gefunden): "Mal so", Kampagne', r.erste);
});

test('typografische Anfuehrungszeichen bilden ebenfalls eine Phrase', async () => {
  const auf = String.fromCharCode(0x201e), zu = String.fromCharCode(0x201c);
  const r = await run({ query: auf + 'Mal so' + zu + ' Kampagne' }, () => [seite(1)]);
  assert(r.cqls[0] === TYP + ' AND text ~ "\\"Mal so\\"" AND text ~ "Kampagne"', JSON.stringify(r.cqls));
});

test('die Reihenfolge der Eingabe bleibt, auch mit einer Phrase in der Mitte', async () => {
  const r = await run({ query: 'Kampagne "Mal so" Sommer' }, () => [seite(1)]);
  assert(r.cqls[0] === TYP + ' AND text ~ "Kampagne" AND text ~ "\\"Mal so\\"" AND text ~ "Sommer"', JSON.stringify(r.cqls));
  assert(r.erste === 'Suchwoerter (alle gefunden): Kampagne, "Mal so", Sommer', r.erste);
});

test('Kuerzel in Grossbuchstaben wie AT, IT, ES bleiben, dieselben Woerter klein fallen weg', async () => {
  const r = await run({ query: 'Markt AT IT es it' }, () => [seite(1)]);
  assert(r.cqls[0] === und('Markt', 'AT', 'IT'), JSON.stringify(r.cqls));
});

test('AND, OR und NOT fallen auch in Grossbuchstaben weg', async () => {
  const r = await run({ query: 'Budget OR Kampagne NOT Sommer' }, () => [seite(1)]);
  assert(r.cqls[0] === und('Budget', 'Kampagne', 'Sommer'), JSON.stringify(r.cqls));
});

test('ein Wort ohne Treffer: nur die eine gueltige Abfrage, Meldung wie bisher', async () => {
  const r = await run({ query: 'Xylophonzauber' }, () => []);
  assert(r.cqls.length === 1 && r.cqls[0] === und('Xylophonzauber'), JSON.stringify(r.cqls));
  assert(r.out === 'No pages matched CQL: ' + und('Xylophonzauber') + '.' + HINWEIS, r.out);
});

test('reines ~-CQL ohne = geht unveraendert durch (haeufigster CQL-Fall des Modells)', async () => {
  const q = 'text ~ "Wellpass"';
  const r = await run({ query: q }, () => [seite(1)]);
  assert(r.cqls.length === 1 && r.cqls[0] === q, JSON.stringify(r.cqls));
  assert(r.erste === 'Pages matched (1):', r.erste);
});

test('Phrase aus Fuellwoertern bleibt erhalten (genau gesucht, ohne Kopfzeile)', async () => {
  const r = await run({ query: '"und oder"' }, () => [seite(1)]);
  assert(r.cqls.length === 1 && r.cqls[0] === TYP + ' AND text ~ "\\"und oder\\""', JSON.stringify(r.cqls));
  assert(r.erste === 'Pages matched (1):', r.erste);
});

test('Phrase in der gelockerten Suche bleibt Phrase, Kopfzeile zeigt sie in Anfuehrungszeichen', async () => {
  const locker = TYP + ' AND (text ~ "\\"Mal so\\"" OR text ~ "Kampagne")';
  const r = await run({ query: '"Mal so" Kampagne' }, cql => (cql === locker ? [seite(2)] : []));
  assert(r.cqls.length === 2 && r.cqls[1] === locker, JSON.stringify(r.cqls));
  assert(r.erste === 'Keine Seite enthaelt alle Suchwoerter ("Mal so", Kampagne). Gelockerte Suche, Seiten mit einem der beiden Woerter:', r.erste);
});

test('Anfuehrungszeichen im Wort werden maskiert, Backslash wird zum Leerzeichen', async () => {
  const r = await run({ query: 'O"Neil Ablage\\Ordner' }, () => [seite(1)]);
  assert(r.cqls[0] === TYP + ' AND text ~ "O\\"Neil" AND text ~ "Ablage Ordner"', JSON.stringify(r.cqls));
});

test('nur Fuellwoerter: wie bisher ein Ausdruck', async () => {
  const r = await run({ query: 'und oder' }, () => []);
  assert(r.cqls.length === 1 && r.cqls[0] === TYP + ' AND text ~ "und oder"', JSON.stringify(r.cqls));
  assert(r.out === 'No pages matched CQL: ' + TYP + ' AND text ~ "und oder".' + HINWEIS, r.out);
});

test('echtes CQL geht unveraendert durch, mit Sortierung', async () => {
  const q = 'space = MARKETING AND type = page';
  const r = await run({ query: q, order: 'newest' }, () => [seite(1), seite(2)]);
  assert(r.cqls.length === 1 && r.cqls[0] === q + ' order by created desc', JSON.stringify(r.cqls));
  assert(r.erste === 'Pages matched (2):', r.erste);
});

test('echtes CQL mit eigener Sortierung bekommt keine zweite; ohne Treffer die Meldung wie bisher', async () => {
  const q = 'type = page order by title';
  const r = await run({ query: q, order: 'newest' }, () => []);
  assert(r.cqls.length === 1 && r.cqls[0] === q, JSON.stringify(r.cqls));
  assert(r.out === 'No pages matched CQL: ' + q + '.' + HINWEIS, r.out);
});

test('Sortierung newest haengt an jeder Abfrage, auch an der gelockerten', async () => {
  const r = await run({ query: 'Leitfaden Pressearbeit', order: 'newest' }, () => []);
  assert(r.cqls.length === 2 && r.cqls.every(c => c.endsWith(' order by created desc')), JSON.stringify(r.cqls));
});

test('content_type blogpost schraenkt jede Abfrage ein', async () => {
  const r = await run({ query: 'Sommer Kampagne', content_type: 'blogpost' }, () => []);
  assert(r.cqls.length === 2 && r.cqls.every(c => c.startsWith('type = blogpost AND ')), JSON.stringify(r.cqls));
});

test('mehr als 8 Woerter: streng ueber die ersten 8, gelockert ueber die ersten 6', async () => {
  const w = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliett'];
  const r = await run({ query: w.join(' ') }, () => []);
  assert(r.cqls[0] === und(...w.slice(0, 8)), JSON.stringify(r.cqls[0]));
  const gruppen = r.cqls[1].split(' OR ');
  assert(gruppen.length === 6 && !r.cqls[1].includes('Golf') && r.cqls[1].includes('Foxtrot'), r.cqls[1]);
  assert(r.out.includes('(Alpha, Bravo, Charlie, Delta, Echo, Foxtrot, Golf, Hotel) oder alle ausser einem der ersten 6.'), r.out);
});

test('limit wird weitergegeben (Vorgabe 10, hoechstens 50)', async () => {
  let r = await run({ query: 'Sommer', limit: '5' }, () => [seite(1)]);
  assert(r.abfragen[0].limit === '5', JSON.stringify(r.abfragen));
  r = await run({ query: 'Sommer' }, () => [seite(1)]);
  assert(r.abfragen[0].limit === '10', JSON.stringify(r.abfragen));
  r = await run({ query: 'Sommer', limit: '500' }, () => [seite(1)]);
  assert(r.abfragen[0].limit === '50', JSON.stringify(r.abfragen));
});

test('Fehler der Suche: Meldung wie bisher', async () => {
  const r = await run({ query: 'Sommer Kampagne' }, () => [], { wirft: true });
  assert(r.json.error === 'Confluence search_pages failed: Request failed with status code 400', JSON.stringify(r.json));
});

test('ohne query: Meldung wie bisher, keine Abfrage', async () => {
  const r = await run({ query: '' }, () => []);
  assert(r.abfragen.length === 0 && /^Parameter "query" is required/.test(r.json.error || ''), JSON.stringify(r.json));
});

test('keine Gedankenstriche und kein Ersatzzeichen in den Meldungen', async () => {
  const faelle = [await run({ query: 'Sommer Kampagne Instagram' }, () => []), await run({ query: 'und oder' }, () => []),
    await run({ query: 'Leitfaden Pressearbeit' }, cql => (cql.includes(' OR ') ? [seite(1)] : [])),
    await run({ query: 'Budget Kampagne' }, () => [seite(1)])];
  for (const f of faelle) assert(!STRICHE.test(f.out) && !f.out.includes(String.fromCharCode(0xfffd)), f.out);
});

start();
