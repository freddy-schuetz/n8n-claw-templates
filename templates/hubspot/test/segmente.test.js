'use strict';
// Tests fuer HubSpot 2.2.0 (08.12.2026), Segmente (HubSpot-Listen, nur lesen): search_segments (Namensteil, Objekttyp auf
// unserer Seite ueber alle Seiten der Suche gefiltert, zuletzt geaenderte zuerst, after), get_record_segments (alle Segmente
// eines Kontakts oder Unternehmens; mit segment JA, NEIN, KEIN SEGMENT, NICHT SICHER), get_segment_members (Mitglieder mit
// Namen aus EINEM Batch-Lesen je Seite, Gesamtzahl aus hs_list_size, Seitenmarke). Dazu Lesemodus, 403 MISSING_SCOPES
// wortgetreu, 429 und 5xx, Server-Knoten. Nur erfundene Namen.
// Aufruf: node templates/hubspot/test/segmente.test.js
const { WF, CODE, SCHLUESSEL, aufruf, antwort, knotenVon, laeufer, assert, ersteZeile, STRICHE } = require('./attrappe');

const { test, start } = laeufer();
const LESEN = [{ cred_key: 'hubspot_pat', cred_value: SCHLUESSEL }, { cred_key: 'hubspot_modus', cred_value: 'lesen' }];
const ae = String.fromCharCode(0xe4), AE = String.fromCharCode(0xc4);
const zu = re => x => re.test(x.url);
const suchen = r => r.hubspot.filter(x => x.method === 'POST' && /\/crm\/v3\/lists\/search$/.test(x.url));
const WER = 'Kontakt 501 (Anna Musterfrau, anna@example.com)';
const fehltListenRecht = () => antwort(403, { status: 'error', category: 'MISSING_SCOPES', correlationId: 'abcd-1234',
  message: 'This app hasn\'t been granted all required scopes to make this call.',
  errors: [{ message: 'One or more of the following scopes are required.', context: { requiredGranularScopes: ['crm.lists.read', 'crm.segments.read'] } }] });
// n zusaetzliche Segmente: jedes zehnte fuer Unternehmen, Namen "Kampagne <i>"
function viele(n) {
  return d => {
    for (let i = 0; i < n; i++) {
      d.segmente.push({ listId: String(1000 + i), name: 'Kampagne ' + i, objectTypeId: i % 10 === 9 ? '0-2' : '0-1', processingType: 'MANUAL',
        processingStatus: 'COMPLETE', updatedAt: new Date(Date.UTC(2024, 0, 1) + i * 3600000).toISOString(), additionalProperties: { hs_list_size: String(i) } });
    }
  };
}

test('1. search_segments ohne query: nur Kontakt-Segmente, zuletzt geaenderte zuerst, Art, Mitglieder, Wiener Zeit; ein Suchaufruf', async () => {
  const r = await aufruf('search_segments', {}, { creds: LESEN });
  assert(r.ok && r.text === 'Segmente: 4, vollstaendig.\nSegmente fuer Kontakte, zuletzt geaenderte zuerst (durchsucht: alle 6 Segmente).\n'
    + '  [11] Newsletter Deutsch | Art: dynamisch | Mitglieder: 4512 | geaendert: 05.12.2026 14:03\n'
    + '  [12] G' + ae + 'ste Sommer 2026 | Art: manuell | Mitglieder: 120 | geaendert: 01.11.2026 09:00\n'
    + '  [13] Newsletter Englisch | Art: dynamisch | Mitglieder: 980 | geaendert: 01.10.2026 10:00\n'
    + '  [15] Messe 2025 | Art: Schnappschuss | Mitglieder: 33 | geaendert: 01.03.2025 09:00\n', r.text);
  const s = suchen(r);
  assert(s.length === 1 && r.hubspot.length === 1 && JSON.stringify(s[0].body) === '{"count":100,"offset":0}', JSON.stringify(r.hubspot.map(x => x.body)));
});

test('2. Namensteil: Gross- und Kleinschreibung und Umlaute egal (gaeste, G' + AE + 'STE), Wortteile treffen', async () => {
  for (const q of ['newsletter', 'NEWS', 'sletter deu']) {
    const r = await aufruf('search_segments', { query: q }, { creds: LESEN });
    const ids = (r.text.match(/^ {2}\[(\d+)\]/gm) || []).map(x => x.trim());
    assert(r.ok && JSON.stringify(ids) === (q === 'sletter deu' ? '["[11]"]' : '["[11]","[13]"]'), q + ': ' + r.text);
    assert(r.text.split('\n')[1].includes('Name enthaelt "' + q + '"'), q + ': Beschreibung');
  }
  for (const q of ['gaeste', 'G' + AE + 'STE', 'g' + ae + 'ste sommer']) {
    const r = await aufruf('search_segments', { query: q }, { creds: LESEN });
    assert(r.ok && /^Segmente: 1, vollstaendig\./.test(r.text) && r.text.includes('[12] G' + ae + 'ste Sommer 2026'), q + ': ' + r.text);
  }
  const s = suchen(await aufruf('search_segments', { query: 'newsletter' }, { creds: LESEN }));
  assert(s.length === 1 && s[0].body.query === undefined, 'query geht nicht an HubSpot (Wortsuche), gefiltert wird hier');
});

test('3. object_type companies (auch company, unternehmen, 0-2): nur Unternehmens-Segmente; Stand bei PROCESSING', async () => {
  for (const art of ['companies', 'company', 'Unternehmen', '0-2']) {
    const r = await aufruf('search_segments', { object_type: art }, { creds: LESEN });
    assert(r.ok && /^Segmente: 2, vollstaendig\.\nSegmente fuer Unternehmen,/.test(r.text) && r.text.includes('  [16] Newsletter Firmen | Art: dynamisch | Mitglieder: 5 | Stand: wird gerade berechnet | geaendert: 01.12.2026 09:00')
      && r.text.includes('  [14] Partnerbetriebe |') && !r.text.includes('[11]'), art + ': ' + r.text);
  }
  const r = await aufruf('search_segments', { object_type: 'deals' }, { creds: LESEN });
  assert(!r.ok && !r.hubspot.length && r.text === 'HubSpot search_segments: object_type "deals" geht hier nicht. Moeglich: contacts (Vorgabe) oder companies. Nichts wurde ausgefuehrt.', r.text);
});

test('4. ueber Seiten: 256 Segmente, die Suche liest alle drei Seiten (offset 0, 100, 200), Objekttyp ueber alle Seiten gefiltert', async () => {
  const r = await aufruf('search_segments', { object_type: 'companies', limit: '50' }, { creds: LESEN, daten: viele(250) });
  const s = suchen(r);
  assert(JSON.stringify(s.map(x => x.body.offset)) === '[0,100,200]' && s.every(x => x.body.count === 100), JSON.stringify(s.map(x => x.body)));
  assert(r.ok && /^Segmente: 27, vollstaendig\./.test(r.text) && r.text.includes('(durchsucht: alle 256 Segmente)'), ersteZeile(r.text) + ' / ' + r.text.split('\n')[1]);
  assert(r.text.includes('[1249] Kampagne 249') && r.text.includes('[14] Partnerbetriebe'), 'Treffer von der letzten und der ersten Seite');
  const zeilen = r.text.split('\n').filter(z => /^ {2}\[/.test(z));
  assert(zeilen[0].startsWith('  [16] Newsletter Firmen') && zeilen[1].startsWith('  [14] Partnerbetriebe') && zeilen[2].startsWith('  [1249] Kampagne 249'), 'Reihenfolge nach Aenderung: ' + zeilen.slice(0, 3).join(' / '));
});

test('5. limit und after: GEKAPPT mit Gesamtzahl und after=, naechste Seite, Ende der Liste; Grenzen', async () => {
  const opt = { creds: LESEN, daten: viele(250) };
  let r = await aufruf('search_segments', { query: 'kampagne' }, opt);
  assert(r.ok && ersteZeile(r.text) === 'GEKAPPT: 20 von 225 Segmenten gezeigt (Treffer 1 bis 20). Die Liste ist nicht vollstaendig. Weiter mit after=20 (gleiche Suche). Oder limit bis 50.', ersteZeile(r.text));
  assert(r.text.split('\n').filter(z => /^ {2}\[/.test(z)).length === 20 && r.text.includes('[1248] Kampagne 248'), 'erste Seite');
  r = await aufruf('search_segments', { query: 'kampagne', after: '220' }, opt);
  assert(r.ok && ersteZeile(r.text) === 'Segmente: Treffer 221 bis 225 von 225, Ende der Liste.' && r.text.includes('[1000] Kampagne 0'), r.text.slice(0, 300));
  r = await aufruf('search_segments', { query: 'kampagne', after: '225' }, opt);
  assert(r.ok && ersteZeile(r.text) === 'Segmente: keine weiteren ab Treffer 226 (225 insgesamt), Ende der Liste.', r.text);
  r = await aufruf('search_segments', { query: 'kampagne', limit: '500' }, opt);
  assert(r.ok && r.text.split('\n').filter(z => /^ {2}\[/.test(z)).length === 50 && r.text.includes('limit auf 50 begrenzt.'), 'limit 50');
  r = await aufruf('search_segments', { after: 'abc' }, opt);
  assert(!r.ok && !r.hubspot.length && /after nimmt die Zahl/.test(r.text), r.text);
  r = await aufruf('search_segments', { query: 'x'.repeat(151) }, opt);
  assert(!r.ok && !r.hubspot.length && /query ist zu lang/.test(r.text), r.text);
});

test('6. Grenze der Suche: mehr als 2000 Segmente, gelesen 20 Seiten, ehrlicher Hinweis', async () => {
  const r = await aufruf('search_segments', { query: 'kampagne 1999' }, { creds: LESEN, daten: viele(2100) });
  assert(suchen(r).length === 20, 'Seiten: ' + suchen(r).length);
  assert(r.ok && r.text.includes('durchsucht: die ersten 2000 von 2106 Segmente') && r.text.includes('Hinweis: HubSpot hat mehr Segmente, als das Werkzeug auf einmal liest'), r.text);
  const k = await aufruf('get_record_segments', { record_id: '501', segment: 'gibtsnicht' }, { creds: LESEN, daten: viele(2100) });
  assert(k.ok && /^NICHT SICHER: /.test(k.text) && k.text.includes('Unter den ersten 2000 Segmenten'), 'kein KEIN SEGMENT ohne volle Suche: ' + k.text);
});

test('7. keine Treffer: Segmente 0, vollstaendig, mit Hinweis auf die andere Art', async () => {
  const r = await aufruf('search_segments', { query: 'gibtsnicht' }, { creds: LESEN });
  assert(r.ok && r.text === 'Segmente: 0, vollstaendig.\nSegmente fuer Kontakte, Name enthaelt "gibtsnicht", zuletzt geaenderte zuerst (durchsucht: alle 6 Segmente).\n'
    + 'Kein Segment fuer Kontakte, dessen Name "gibtsnicht" enthaelt. Ein kuerzeres Wort oder eine andere Schreibweise versuchen. Segmente fuer Unternehmen mit object_type companies.', r.text);
});

test('8. get_record_segments ohne segment: alle Segmente mit Namen (Batch listIds), Wiener Datum, nach Namen', async () => {
  const r = await aufruf('get_record_segments', { record_id: '501' }, { creds: LESEN });
  assert(r.ok && r.text === 'Segmente: 2, vollstaendig.\n' + WER + ' ist in diesen Segmenten (nach Namen):\n'
    + '  [12] G' + ae + 'ste Sommer 2026 | Art: manuell | Mitglieder: 120 | im Segment seit: 16.06.2026\n'
    + '  [11] Newsletter Deutsch | Art: dynamisch | Mitglieder: 4512 | im Segment seit: 01.02.2026\n', r.text);
  assert(JSON.stringify(r.hubspot.map(x => x.method + ' ' + x.url.replace('https://api.hubapi.com', ''))) === JSON.stringify([
    'GET /crm/v3/objects/contacts/501?properties=firstname%2Clastname%2Cemail', 'GET /crm/v3/lists/records/0-1/501/memberships',
    'GET /crm/v3/lists?listIds=11&listIds=12']), JSON.stringify(r.hubspot.map(x => x.url)));
  const k = await aufruf('get_record_segments', { record_id: '502' }, { creds: LESEN });
  assert(k.ok && k.text === 'Segmente: 0, vollstaendig.\nKontakt 502 (Bernd Beispiel, bernd@example.org) ist in keinem Segment.' && k.hubspot.length === 2, k.text);
});

test('9. mit segment (Namensteil): JA mit genau den passenden Segmenten, auch mit Umlaut anders geschrieben', async () => {
  let r = await aufruf('get_record_segments', { record_id: '501', segment: 'newsletter' }, { creds: LESEN });
  assert(r.ok && r.text === 'JA: ' + WER + ' ist in einem Segment, dessen Name "newsletter" enthaelt:\n  [11] Newsletter Deutsch | Art: dynamisch | Mitglieder: 4512 | im Segment seit: 01.02.2026\n', r.text);
  assert(!suchen(r).length, 'bei JA keine Suche ueber alle Segmente');
  r = await aufruf('get_record_segments', { record_id: '501', segment: 'GAESTE sommer' }, { creds: LESEN });
  assert(r.ok && /^JA: /.test(r.text) && r.text.includes('[12] G' + ae + 'ste Sommer 2026'), r.text);
});

test('10. mehrere Treffer: alle nennen', async () => {
  const r = await aufruf('get_record_segments', { record_id: '501', segment: 'newsletter' }, { creds: LESEN, daten: d => {
    d.mitgliedschaften['0-1/501'].push({ listId: '13', firstAddedTimestamp: '2026-04-01T10:00:00.000Z', lastAddedTimestamp: '2026-04-01T10:00:00.000Z' }); } });
  assert(r.ok && ersteZeile(r.text) === 'JA: ' + WER + ' ist in 2 Segmenten, deren Name "newsletter" enthaelt:' && r.text.includes('[11] Newsletter Deutsch')
    && r.text.includes('[13] Newsletter Englisch') && !r.text.includes('[12]'), r.text);
});

test('11. NEIN: es gibt Segmente dieses Namens, der Kontakt ist in keinem; die Segmente werden genannt', async () => {
  const r = await aufruf('get_record_segments', { record_id: '501', segment: 'englisch' }, { creds: LESEN });
  assert(r.ok && r.text === 'NEIN: ' + WER + ' ist in keinem Segment, dessen Name "englisch" enthaelt. Segmente fuer Kontakte mit diesem Namen gibt es (1):\n'
    + '  [13] Newsletter Englisch | Art: dynamisch | Mitglieder: 980\n' + WER + ' ist in 2 anderen Segmenten (ohne segment alle zeigen).', r.text);
  const v = await aufruf('get_record_segments', { record_id: '501', segment: 'kampagne' }, { creds: LESEN, daten: viele(30) });
  assert(v.ok && /Segmente fuer Kontakte mit diesem Namen gibt es \(27\):/.test(v.text) && v.text.includes('und 17 weitere (alle mit search_segments)')
    && (v.text.match(/^ {2}\[/gm) || []).length === 10, v.text);
});

test('12. KEIN SEGMENT: weder Name noch Kennung gibt es, ausdruecklich, damit das Modell nicht auf nein schliesst', async () => {
  let r = await aufruf('get_record_segments', { record_id: '501', segment: 'gibtsnicht' }, { creds: LESEN });
  assert(r.ok && r.text === 'KEIN SEGMENT: In HubSpot gibt es kein Segment fuer Kontakte, dessen Name "gibtsnicht" enthaelt (durchsucht: alle 6 Segmente). Ob '
    + WER + ' im gemeinten Segment ist, laesst sich so nicht beantworten: den Namen mit search_segments pruefen (kuerzeres Wort, andere Schreibweise) und nicht mit nein antworten.', r.text);
  r = await aufruf('get_record_segments', { record_id: '501', segment: 'partnerbetriebe' }, { creds: LESEN });
  assert(r.ok && /^KEIN SEGMENT: In HubSpot gibt es kein Segment fuer Kontakte/.test(r.text), 'Name nur bei Unternehmen: ' + r.text);
  r = await aufruf('get_record_segments', { record_id: '501', segment: '99' }, { creds: LESEN });
  assert(r.ok && r.text === 'KEIN SEGMENT: Ein Segment mit der Kennung 99 gibt es in HubSpot nicht (HTTP 404). Ob ' + WER
    + ' im gemeinten Segment ist, laesst sich so nicht sagen; das Segment mit search_segments nach dem Namen suchen und nicht mit nein antworten.', r.text);
});

test('13. mit segment als Kennung: JA, NEIN, falsche Art', async () => {
  let r = await aufruf('get_record_segments', { record_id: '501', segment: '11' }, { creds: LESEN });
  assert(r.ok && r.text === 'JA: ' + WER + ' ist im Segment [11] Newsletter Deutsch (dynamisch, 4512 Mitglieder), im Segment seit 01.02.2026.' && r.hubspot.length === 3, r.text);
  r = await aufruf('get_record_segments', { record_id: '501', segment: '13' }, { creds: LESEN });
  assert(r.ok && r.text === 'NEIN: ' + WER + ' ist nicht im Segment [13] Newsletter Englisch (dynamisch, 980 Mitglieder). ' + WER + ' ist in 2 anderen Segmenten (ohne segment alle zeigen).', r.text);
  r = await aufruf('get_record_segments', { record_id: '501', segment: '14' }, { creds: LESEN });
  assert(r.ok && r.text === 'NEIN: Das Segment [14] Partnerbetriebe (manuell, 2 Mitglieder) enthaelt Unternehmen, keine Kontakte; ' + WER
    + ' kann darin nicht sein. Fuer Unternehmen object_type companies angeben.', r.text);
});

test('14. Unternehmen: object_type companies, Segmente von 601 ueber 0-2', async () => {
  const r = await aufruf('get_record_segments', { record_id: '601', object_type: 'companies', segment: 'partner' }, { creds: LESEN });
  assert(r.ok && /^JA: Unternehmen 601 \(Beispiel GmbH, beispiel\.example\) ist in einem Segment, dessen Name "partner" enthaelt:/.test(r.text), r.text);
  assert(r.hubspot.some(x => /\/lists\/records\/0-2\/601\/memberships$/.test(x.url)) && /objects\/companies\/601\?properties=name%2Cdomain/.test(r.hubspot[0].url), JSON.stringify(r.hubspot.map(x => x.url)));
});

test('15. Eingaben: record_id fehlt oder keine Zahl, Kontakt gibt es nicht (404), segment zu lang', async () => {
  let r = await aufruf('get_record_segments', {}, { creds: LESEN });
  assert(!r.ok && !r.hubspot.length && r.text === 'HubSpot get_record_segments: record_id fehlt (Kennung des Kontakts, finden mit search_contacts). Nichts wurde ausgefuehrt.', r.text);
  r = await aufruf('get_record_segments', { record_id: 'Anna Musterfrau' }, { creds: LESEN });
  assert(!r.ok && !r.hubspot.length && /record_id muss die Zahl-Kennung aus HubSpot sein .*erst suchen mit search_contacts/.test(r.text), r.text);
  r = await aufruf('get_record_segments', { record_id: '599' }, { creds: LESEN });
  assert(!r.ok && r.hubspot.length === 1 && r.text === 'HubSpot get_record_segments: kein Kontakt mit der Kennung 599 (HTTP 404). Mit search_contacts nach dem Namen suchen.', r.text);
  r = await aufruf('get_record_segments', { record_id: '501', segment: 'y'.repeat(151) }, { creds: LESEN });
  assert(!r.ok && !r.hubspot.length && /segment ist zu lang/.test(r.text), r.text);
});

test('16. Seiten der Mitgliedschaften und Namen in Bloecken zu 50 (GET lists?listIds=)', async () => {
  const r = await aufruf('get_record_segments', { record_id: '501' }, { creds: LESEN, daten: d => {
    viele(120)(d);
    d.mitgliedschaften['0-1/501'] = d.segmente.filter(l => l.objectTypeId === '0-1').map(l => ({ listId: l.listId, firstAddedTimestamp: '2026-05-01T10:00:00.000Z', lastAddedTimestamp: '2026-05-01T10:00:00.000Z' }));
    d.mitgliedschaftSeite = 40;
  } });
  const m = r.hubspot.filter(zu(/\/lists\/records\//)), n = r.hubspot.filter(zu(/\/crm\/v3\/lists\?/));
  assert(JSON.stringify(m.map(x => new URL(x.url).searchParams.get('after'))) === '[null,"40","80"]', JSON.stringify(m.map(x => x.url)));
  assert(JSON.stringify(n.map(x => new URL(x.url).searchParams.getAll('listIds').length)) === '[50,50,12]', JSON.stringify(n.map(x => new URL(x.url).searchParams.getAll('listIds').length)));
  assert(r.ok && /^Segmente: 112, vollstaendig\./.test(r.text), ersteZeile(r.text));
});

test('17. NICHT SICHER: Namen einzelner Segmente nicht lesbar; ohne segment Kennungen mit Hinweis', async () => {
  const opt = { creds: LESEN, stoerungen: [{ wenn: zu(/\/crm\/v3\/lists\?/), antwort: antwort(500, { message: 'internal error' }), mal: 2 }] };
  let r = await aufruf('get_record_segments', { record_id: '501', segment: 'englisch' }, opt);
  assert(r.ok && /^NICHT SICHER: Unter den lesbaren Segmenten von Kontakt 501 .* die Namen von 2 Segmenten sind aber nicht lesbar\./.test(r.text)
    && r.text.includes('Hinweis: Namen von 2 Segmenten nicht lesbar') && !suchen(r).length, r.text);
  r = await aufruf('get_record_segments', { record_id: '501' }, opt);
  assert(r.ok && r.text.includes('  [11] (Name nicht lesbar) | im Segment seit: 01.02.2026') && r.text.includes('Grund: HubSpot-Fehler (HTTP 500'), r.text);
  r = await aufruf('get_record_segments', { record_id: '501', segment: '11' }, opt);
  assert(r.ok && /^JA: .* ist im Segment \[11\], im Segment seit 01\.02\.2026\./.test(r.text), 'Kennung trifft auch ohne Namen: ' + r.text);
});

test('18. get_segment_members: Kontakte mit Name, Firma, E-Mail aus EINEM Batch-Lesen; Gesamtzahl hs_list_size; after', async () => {
  let r = await aufruf('get_segment_members', { segment_id: '11', limit: '1' }, { creds: LESEN });
  assert(r.ok && r.text === 'GEKAPPT: 1 von 4512 Mitgliedern gezeigt. Die Liste ist nicht vollstaendig. Weiter mit after=cur1. Oder limit bis 100.\n'
    + 'Segment [11] Newsletter Deutsch: Kontakte, dynamisch, laut HubSpot 4512 Mitglieder.\n'
    + '  [501] Anna Musterfrau | Firma: Beispiel GmbH | E-Mail: anna@example.com | im Segment seit: 15.01.2026\n', r.text);
  const b = r.hubspot.filter(zu(/batch\/read$/));
  assert(b.length === 1 && JSON.stringify(b[0].body) === '{"inputs":[{"id":"501"}],"properties":["firstname","lastname","email","company"]}', JSON.stringify(b.map(x => x.body)));
  assert(/\/lists\/11\/memberships\?limit=1$/.test(r.hubspot[1].url), r.hubspot[1].url);
  r = await aufruf('get_segment_members', { segment_id: '11', after: 'cur1' }, { creds: LESEN });
  assert(r.ok && ersteZeile(r.text) === 'Mitglieder: 1 weitere, Ende der Liste.' && r.text.includes('[502] Bernd Beispiel | Firma: Muster AG | E-Mail: bernd@example.org')
    && /memberships\?limit=25&after=cur1$/.test(r.hubspot[1].url), r.text);
  r = await aufruf('get_segment_members', { segment_id: '11' }, { creds: LESEN });
  assert(r.ok && ersteZeile(r.text) === 'Mitglieder: 2, vollstaendig.' && r.hubspot.filter(zu(/batch\/read$/)).length === 1, r.text);
});

test('19. get_segment_members: Unternehmen mit Name und Domain; leeres Segment; 100 Mitglieder in einem Batch', async () => {
  let r = await aufruf('get_segment_members', { segment_id: '14' }, { creds: LESEN });
  assert(r.ok && r.text.includes('Segment [14] Partnerbetriebe: Unternehmen, manuell, laut HubSpot 2 Mitglieder.') && r.text.includes('  [601] Beispiel GmbH | Domain: beispiel.example | im Segment seit: 15.01.2026')
    && JSON.stringify(r.hubspot.filter(zu(/batch\/read$/))[0].body.properties) === '["name","domain"]', r.text);
  r = await aufruf('get_segment_members', { segment_id: '15' }, { creds: LESEN });
  assert(r.ok && /^Mitglieder: 0, vollstaendig\.\nSegment \[15\] Messe 2025: Kontakte, Schnappschuss, laut HubSpot 33 Mitglieder\.\nHubSpot liefert fuer dieses Segment keine Mitglieder\./.test(r.text)
    && !r.hubspot.filter(zu(/batch\/read$/)).length, r.text);
  r = await aufruf('get_segment_members', { segment_id: '11', limit: '100' }, { creds: LESEN, daten: d => {
    for (let i = 0; i < 150; i++) d.contacts[String(5000 + i)] = { firstname: 'Vorname' + i, lastname: 'Nachname', email: 'p' + i + '@example.com' };
    d.segmentMitglieder['11'] = Object.keys(d.contacts); } });
  const b = r.hubspot.filter(zu(/batch\/read$/));
  assert(r.ok && b.length === 1 && b[0].body.inputs.length === 100 && /Weiter mit after=cur100\./.test(ersteZeile(r.text)), ersteZeile(r.text));
  r = await aufruf('get_segment_members', { segment_id: '11', limit: '500' }, { creds: LESEN });
  assert(r.ok && /memberships\?limit=100$/.test(r.hubspot[1].url) && r.text.includes('limit auf 100 begrenzt.'), r.hubspot[1].url);
});

test('20. get_segment_members: Eingaben und 404', async () => {
  let r = await aufruf('get_segment_members', {}, { creds: LESEN });
  assert(!r.ok && !r.hubspot.length && /segment_id fehlt/.test(r.text), r.text);
  r = await aufruf('get_segment_members', { segment_id: 'Newsletter Deutsch' }, { creds: LESEN });
  assert(!r.ok && !r.hubspot.length && /segment_id muss die Zahl-Kennung des Segments sein/.test(r.text) && /search_segments/.test(r.text), r.text);
  r = await aufruf('get_segment_members', { segment_id: '99' }, { creds: LESEN });
  assert(!r.ok && r.hubspot.length === 1 && r.text === 'HubSpot get_segment_members: kein Segment mit der Kennung 99 (HTTP 404). Mit search_segments nach dem Namen suchen.', r.text);
  r = await aufruf('get_segment_members', { segment_id: '11', after: 'a b' }, { creds: LESEN });
  assert(!r.ok && !r.hubspot.length && /after nimmt den Wert/.test(r.text), r.text);
});

test('21. Lesemodus: alle drei Werkzeuge laufen mit hubspot_modus = lesen, schreibende bleiben gesperrt', async () => {
  for (const [w, roh] of [['search_segments', {}], ['get_record_segments', { record_id: '501' }], ['get_segment_members', { segment_id: '11' }]]) {
    const r = await aufruf(w, roh, { creds: LESEN });
    assert(r.ok && r.hubspot.length > 0 && r.hubspot.every(x => x.method === 'GET' || /\/search$|\/batch\/read$/.test(x.url)), w + ': ' + r.text);
  }
  const r = await aufruf('create_contact', { email: 'neu@example.com' }, { creds: LESEN });
  assert(!r.ok && !r.hubspot.length && r.text.includes('auf Lesen gestellt'), r.text);
  assert(!/'(search_segments|get_record_segments|get_segment_members)'/.test(CODE.slice(CODE.indexOf('const SCHREIBEND'), CODE.indexOf('];', CODE.indexOf('const SCHREIBEND')))), 'kein Segmentwerkzeug in SCHREIBEND');
});

test('22. 403 MISSING_SCOPES wortgetreu mit dem fehlenden Recht, bei allen drei Werkzeugen; kein zweiter Versuch', async () => {
  const opt = { creds: LESEN, stoerungen: [{ wenn: zu(/\/crm\/v3\/lists/), antwort: fehltListenRecht(), mal: 5 }] };
  const soll = 'dem Schluessel fehlt das Recht crm.lists.read (HTTP 403); HubSpot nennt als moegliche Rechte auch crm.segments.read. Das Recht beim Service Key ergaenzen (HubSpot: Development, Keys, Service keys, Edit) und erneut versuchen.';
  let r = await aufruf('search_segments', {}, opt);
  assert(!r.ok && r.text === 'HubSpot search_segments: ' + soll && r.hubspot.length === 1, r.text);
  r = await aufruf('get_record_segments', { record_id: '501', segment: 'x' }, opt);
  assert(!r.ok && r.text === 'HubSpot get_record_segments: Segmente von ' + WER + ' nicht lesbar: ' + soll, r.text);
  r = await aufruf('get_segment_members', { segment_id: '11' }, opt);
  assert(!r.ok && r.text === 'HubSpot get_segment_members: ' + soll && r.hubspot.length === 1, r.text);
});

test('23. 429 wartet und versucht einmal neu; 502 dauerhaft: ehrlicher Fehler; Netzfehler: ein zweiter Versuch', async () => {
  let r = await aufruf('search_segments', {}, { creds: LESEN, stoerungen: [{ wenn: zu(/lists\/search$/), antwort: antwort(429, { message: 'You have reached your secondly limit.' }, { 'x-hubspot-ratelimit-interval-milliseconds': '1000' }) }] });
  assert(r.ok && suchen(r).length === 2 && JSON.stringify(r.warten) === '[1000]', JSON.stringify(r.warten) + ' ' + r.text);
  r = await aufruf('get_segment_members', { segment_id: '11' }, { creds: LESEN, stoerungen: [{ wenn: zu(/memberships/), antwort: antwort(502, { message: 'Bad Gateway' }), mal: 2 }] });
  assert(!r.ok && r.text === 'HubSpot get_segment_members: Mitglieder von Segment 11 nicht lesbar: HubSpot-Fehler (HTTP 502, auch nach einer Pause von 2 s): Bad Gateway. Spaeter erneut versuchen.', r.text);
  r = await aufruf('get_record_segments', { record_id: '501' }, { creds: LESEN, stoerungen: [{ wenn: zu(/\/lists\/records\//), wirft: 'timeout of 30000ms exceeded' }] });
  assert(r.ok && r.hubspot.filter(zu(/\/lists\/records\//)).length === 2 && /^Segmente: 2, vollstaendig\./.test(r.text), r.text);
  r = await aufruf('get_record_segments', { record_id: '501', segment: 'gibtsnicht' }, { creds: LESEN, stoerungen: [{ wenn: zu(/lists\/search$/), antwort: antwort(503, { message: 'Service Unavailable' }), mal: 2 }] });
  assert(r.ok && /^NEIN: .* ist in keinem Segment, dessen Name "gibtsnicht" enthaelt \(geprueft an allen 2 Segmenten, in denen der Kontakt ist\)\. Ob es ein Segment dieses Namens ueberhaupt gibt, war nicht pruefbar: HubSpot-Fehler \(HTTP 503/.test(r.text), r.text);
});

test('24. Server-Knoten: drei Werkzeuge, Felder und Pflichtfelder, Beschreibungen nennen die Antworten', async () => {
  const felder = w => Object.keys(knotenVon(w).parameters.workflowInputs.value);
  const pflicht = w => knotenVon(w).parameters.workflowInputs.schema.filter(s => s.required && s.id !== 'action').map(s => s.id).join(',');
  assert(JSON.stringify(felder('search_segments')) === '["action","query","object_type","limit","after"]' && pflicht('search_segments') === '', 'search_segments');
  assert(JSON.stringify(felder('get_record_segments')) === '["action","record_id","object_type","segment"]' && pflicht('get_record_segments') === 'record_id', 'get_record_segments');
  assert(JSON.stringify(felder('get_segment_members')) === '["action","segment_id","limit","after"]' && pflicht('get_segment_members') === 'segment_id', 'get_segment_members');
  const d = knotenVon('get_record_segments').parameters.description;
  assert(/JA/.test(d) && /NEIN/.test(d) && /KEIN SEGMENT/.test(d) && /do not answer no/.test(d), d);
  for (const w of ['search_segments', 'get_record_segments', 'get_segment_members']) {
    assert(WF.server.connections[w].ai_tool[0][0].node === 'MCP Server Trigger', w + ': Kante');
    assert(!JSON.stringify(knotenVon(w)).includes("\\'") && !/[^\x20-\x7e]/.test(JSON.stringify(knotenVon(w).parameters.workflowInputs.value)), w + ': ASCII ohne Apostroph');
  }
});

test('25. Ausgaben: kein Gedankenstrich, kein Schluessel, Laenge begrenzt (GEKAPPT nach ganzen Zeilen)', async () => {
  const r = await aufruf('get_record_segments', { record_id: '501' }, { creds: LESEN, daten: d => {
    for (let i = 0; i < 400; i++) d.segmente.push({ listId: String(3000 + i), name: 'Sehr langer Segmentname fuer die Laengenprobe Nummer ' + i + ' mit noch mehr Text dahinter',
      objectTypeId: '0-1', processingType: 'DYNAMIC', additionalProperties: { hs_list_size: '1' } });
    d.mitgliedschaften['0-1/501'] = d.segmente.filter(l => +l.listId >= 3000).map(l => ({ listId: l.listId, lastAddedTimestamp: '2026-05-01T10:00:00.000Z' })); } });
  assert(r.ok && r.text.length <= 12500 && /^GEKAPPT: wegen der Laenge gezeigt \d+ von 400 Segmenten\. Die Liste ist nicht vollstaendig; ein bestimmtes Segment mit segment pruefen\./.test(r.text), ersteZeile(r.text) + ' ' + r.text.length);
  for (const [w, roh] of [['search_segments', { query: 'news' }], ['get_record_segments', { record_id: '501', segment: 'englisch' }], ['get_segment_members', { segment_id: '11' }]]) {
    const t = (await aufruf(w, roh, { creds: LESEN })).text;
    assert(!STRICHE.test(t) && !t.includes(SCHLUESSEL) && !/Bearer/.test(t), w + ': ' + t);
  }
});

start();
