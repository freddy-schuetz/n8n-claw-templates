'use strict';
// Tests fuer HubSpot 2.0.0 (28.11.2026), Suche: Volltext ohne property, Filter mit allen 13 Operatoren, vollstaendige Liste
// der Operatoren in jeder Fehlermeldung der Suche, Datum als ganzer Tag in Wiener Zeit, Blaettern mit after und Gesamtzahl,
// Grenzen der Such-Schnittstelle (200 je Seite, 10.000 Treffer). Nur erfundene Werte.
// Aufruf: node templates/hubspot/test/suche.test.js
const { aufruf, antwort, laeufer, assert, ersteZeile, alleOperatoren, SCHLUESSEL, OPERATOREN } = require('./attrappe');

const suchAufrufe = r => r.hubspot.filter(x => /\/search$/.test(x.url));
// n Treffer, total gesamt, ab after
function viele(gesamt) {
  return (typ, body) => {
    const ab = Number(body.after || 0);
    const n = Math.max(0, Math.min(body.limit, gesamt - ab));
    const results = Array.from({ length: n }, (_, i) => ({ id: String(10000 + ab + i), properties: { firstname: 'Person', lastname: String(ab + i + 1), email: 'p' + (ab + i + 1) + '@example.com', company: 'Beispiel GmbH' } }));
    const r = { total: gesamt, results };
    if (ab + n < gesamt) r.paging = { next: { after: String(ab + n) } };
    return r;
  };
}
const leer = () => ({ total: 0, results: [] });
const wien = (iso) => String(Date.parse(iso));

const { test, start } = laeufer();

test('1. Volltext ohne property: query im Body, kein Filter, Felder ohne Telefon, Bearer-Schluessel, limit 10', async () => {
  const r = await aufruf('search_contacts', { query: 'Musterfrau' });
  const s = suchAufrufe(r);
  assert(r.ok && s.length === 1 && s[0].method === 'POST' && s[0].url === 'https://api.hubapi.com/crm/v3/objects/contacts/search', JSON.stringify(s));
  assert(s[0].body.query === 'Musterfrau' && !s[0].body.filterGroups && s[0].body.limit === 10, JSON.stringify(s[0].body));
  assert(!s[0].body.properties.includes('phone') && !s[0].body.properties.includes('mobilephone'), 'Telefon in der Liste angefragt');
  assert(s[0].headers.Authorization === 'Bearer ' + SCHLUESSEL, 'Bearer fehlt');
  assert(r.text.split('\n')[1] === 'Suche: Volltext "Musterfrau" in den Standardfeldern.', r.text);
});

test('2. alle 13 Operatoren gehen als Filter an HubSpot (mit den passenden Werten)', async () => {
  for (const op of OPERATOREN) {
    const roh = { property: 'lastname', operator: op.toLowerCase() };
    if (op === 'BETWEEN') Object.assign(roh, { property: 'amount', query: '100', high_value: '200' });
    else if (op === 'IN' || op === 'NOT_IN') roh.query = 'musterfrau, beispiel';
    else if (!/HAS_PROPERTY/.test(op)) roh.query = 'Musterfrau';
    const r = await aufruf('search_deals', roh, { suche: leer });
    const f = suchAufrufe(r)[0].body.filterGroups[0].filters[0];
    assert(r.ok && f.operator === op, op + ': ' + JSON.stringify(f) + ' / ' + r.text);
    if (op === 'BETWEEN') assert(f.value === '100' && f.highValue === '200', 'BETWEEN: ' + JSON.stringify(f));
    if (op === 'IN' || op === 'NOT_IN') assert(JSON.stringify(f.values) === '["musterfrau","beispiel"]' && f.value === undefined, op + ': ' + JSON.stringify(f));
    if (/HAS_PROPERTY/.test(op)) assert(f.value === undefined && f.values === undefined, op + ': Wert mitgeschickt');
  }
});

test('3. Zeichen und Kurzformen: >= wird GTE, contains wird CONTAINS_TOKEN, not in wird NOT_IN, = wird EQ', async () => {
  for (const [ein, aus] of [['>=', 'GTE'], ['contains', 'CONTAINS_TOKEN'], ['not in', 'NOT_IN'], ['=', 'EQ'], ['!=', 'NEQ'], ['<', 'LT']]) {
    const r = await aufruf('search_companies', { property: 'name', operator: ein, query: 'beispiel' }, { suche: leer });
    assert(suchAufrufe(r)[0].body.filterGroups[0].filters[0].operator === aus, ein + ' -> ' + JSON.stringify(suchAufrufe(r)[0].body));
  }
});

test('4. jede Abweisung der Suche nennt alle 13 Operatoren und ruft HubSpot nicht', async () => {
  const faelle = [
    ['unbekannter Operator', { property: 'email', operator: 'LIKE', query: 'x' }, 'operator "LIKE" kennt HubSpot nicht'],
    ['Wert fehlt', { property: 'email', operator: 'EQ' }, 'Fuer operator EQ fehlt der Vergleichswert in query'],
    ['BETWEEN ohne high_value', { property: 'amount', operator: 'BETWEEN', query: '5' }, 'obere Grenze in high_value'],
    ['operator ohne property', { operator: 'EQ', query: 'x' }, 'nur zusammen mit property'],
    ['nichts angegeben', {}, 'Es fehlt query (Suchtext) oder property'],
    ['property unlesbar', { property: 'E-Mail Adresse', query: 'x' }, 'property nimmt den internen Namen'],
    ['sort unlesbar', { query: 'x', sort: 'name; drop' }, 'sort nimmt genau eine Eigenschaft'],
    ['after unlesbar', { query: 'x', after: 'abc' }, 'after nimmt die Zahl'],
    ['after ab 10000', { query: 'x', after: '10000' }, 'hoechstens 10000 Treffer'],
  ];
  for (const [name, roh, text] of faelle) {
    const r = await aufruf('search_contacts', roh);
    assert(!r.ok && r.text.includes(text), name + ': ' + r.text);
    assert(alleOperatoren(r.text), name + ': nicht alle 13 Operatoren: ' + r.text);
    assert(!r.hubspot.length, name + ': HubSpot gerufen');
    assert(/Nichts wurde ausgefuehrt\.$/.test(r.text), name + ': Schluss');
  }
});

test('5. HTTP 400 der Suche: HubSpot-Meldung wortlich, dazu alle 13 Operatoren', async () => {
  const r = await aufruf('search_deals', { property: 'nichtda', operator: 'EQ', query: '1' }, { stoerungen: [{ wenn: x => /search/.test(x.url),
    antwort: antwort(400, { status: 'error', message: 'There was a problem with the request.', category: 'VALIDATION_ERROR', correlationId: 'c0rr-0001',
      errors: [{ message: 'Property nichtda does not exist' }] }) }] });
  assert(!r.ok && r.text.startsWith('HubSpot search_deals: HubSpot lehnt die Anfrage ab (HTTP 400): There was a problem with the request; Property nichtda does not exist (HubSpot-Kennung c0rr-0001). Suchoperatoren (alle 13): '), r.text);
  assert(alleOperatoren(r.text), r.text);
});

test('6. Datum in Wiener Zeit: EQ wird der ganze Tag (BETWEEN), GT/GTE/LT/LTE an den Tagesgrenzen, Sommerzeit, Uhrzeit genau', async () => {
  const f = async (roh) => { const r = await aufruf('search_deals', Object.assign({ property: 'closedate' }, roh), { suche: leer }); return { f: suchAufrufe(r)[0].body.filterGroups[0].filters[0], r }; };
  let x = await f({ operator: 'EQ', query: '31.12.2026' });
  assert(x.f.operator === 'BETWEEN' && x.f.value === wien('2026-12-30T23:00:00Z') && x.f.highValue === String(Date.parse('2026-12-31T23:00:00Z') - 1), 'EQ: ' + JSON.stringify(x.f));
  assert(x.r.text.split('\n')[1] === 'Suche: closedate am 31.12.2026 (Datum in Wiener Zeit, ganzer Tag).', x.r.text);
  x = await f({ operator: 'GTE', query: '2026-07-01' });
  assert(x.f.operator === 'GTE' && x.f.value === wien('2026-06-30T22:00:00Z'), 'GTE Sommerzeit: ' + JSON.stringify(x.f));
  x = await f({ operator: 'GT', query: '01.07.2026' });
  assert(x.f.value === String(Date.parse('2026-07-01T22:00:00Z') - 1), 'GT: ' + JSON.stringify(x.f));
  x = await f({ operator: 'LT', query: '01.12.2026' });
  assert(x.f.value === wien('2026-11-30T23:00:00Z'), 'LT: ' + JSON.stringify(x.f));
  x = await f({ operator: 'LTE', query: '1.12.2026' });
  assert(x.f.value === String(Date.parse('2026-12-01T23:00:00Z') - 1), 'LTE: ' + JSON.stringify(x.f));
  x = await f({ operator: 'BETWEEN', query: '01.12.2026', high_value: '2026-12-31' });
  assert(x.f.value === wien('2026-11-30T23:00:00Z') && x.f.highValue === String(Date.parse('2026-12-31T23:00:00Z') - 1), 'BETWEEN: ' + JSON.stringify(x.f));
  x = await f({ operator: 'GTE', query: '28.11.2026 14:30' });
  assert(x.f.value === wien('2026-11-28T13:30:00Z'), 'Uhrzeit: ' + JSON.stringify(x.f));
  x = await f({ operator: 'EQ', query: '31.02.2026' });
  assert(x.f.operator === 'EQ' && x.f.value === '31.02.2026', 'kein Datum bleibt Text: ' + JSON.stringify(x.f));
  x = await f({ operator: 'GT', query: '1767222000000' });
  assert(x.f.value === '1767222000000', 'Millisekunden bleiben: ' + JSON.stringify(x.f));
});

test('7. Blaettern: GEKAPPT mit Gesamtzahl, Bereich und after; letzte Seite sagt Ende der Liste', async () => {
  let r = await aufruf('search_contacts', { query: 'Person' }, { suche: viele(57) });
  assert(ersteZeile(r.text) === 'GEKAPPT: 10 von 57 Kontakten gezeigt (Treffer 1 bis 10). Die Liste ist nicht vollstaendig. Weiter mit after=10 (gleiche Suche). Oder limit bis 200.', ersteZeile(r.text));
  assert(r.text.split('\n').filter(z => z.startsWith('  [')).length === 10, 'Zeilen');
  r = await aufruf('search_contacts', { query: 'Person', after: '50' }, { suche: viele(57) });
  assert(suchAufrufe(r)[0].body.after === '50', JSON.stringify(suchAufrufe(r)[0].body));
  assert(ersteZeile(r.text) === 'Kontakte: Treffer 51 bis 57 von 57, Ende der Liste.', ersteZeile(r.text));
  r = await aufruf('search_contacts', { query: 'Person', after: '60' }, { suche: viele(57) });
  assert(ersteZeile(r.text) === 'Kontakte: keine weiteren ab Treffer 61 (57 insgesamt), Ende der Liste.', ersteZeile(r.text));
  r = await aufruf('search_contacts', { query: 'Person', limit: '200' }, { suche: viele(57) });
  assert(ersteZeile(r.text) === 'Kontakte: 57, vollstaendig.', ersteZeile(r.text));
});

test('8. Grenzen: limit hoechstens 200 (mit Hinweis), nie ueber Treffer 10000 hinaus, Hinweis bei mehr als 10000', async () => {
  let r = await aufruf('search_contacts', { query: 'Person', limit: '500' }, { suche: viele(30) });
  assert(suchAufrufe(r)[0].body.limit === 200 && r.text.split('\n')[1].includes('limit auf 200 begrenzt.'), r.text.split('\n').slice(0, 2).join(' / '));
  r = await aufruf('search_contacts', { query: 'Person', after: '9995' }, { suche: viele(23456) });
  assert(suchAufrufe(r)[0].body.limit === 5, 'limit an der Grenze: ' + suchAufrufe(r)[0].body.limit);
  const z = ersteZeile(r.text);
  assert(z.startsWith('GEKAPPT: 5 von 23456 Kontakten gezeigt (Treffer 9996 bis 10000).') && !z.includes('Weiter mit') && z.includes('Durchblaettern geht nur bis Treffer 10000; die Suche eingrenzen.'), z);
  r = await aufruf('search_contacts', { query: 'Person' }, { suche: viele(23456) });
  assert(ersteZeile(r.text).includes('Weiter mit after=10') && ersteZeile(r.text).includes('Durchblaettern geht nur bis Treffer 10000'), ersteZeile(r.text));
});

test('9. Ausgabe zu lang: Schnitt nach ganzen Zeilen, gezeigt N von M, after zeigt auf den ersten nicht gezeigten Treffer', async () => {
  const lang = (typ, body) => ({ total: 200, results: Array.from({ length: body.limit }, (_, i) => ({ id: String(20000 + i), properties: { firstname: 'Name', lastname: 'X'.repeat(100) + i, email: 'e' + i + '@example.com', company: 'Firma ' + 'Y'.repeat(60), jobtitle: 'Rolle ' + 'Z'.repeat(40) } })), paging: { next: { after: String(body.limit) } } });
  const r = await aufruf('search_contacts', { query: 'x', limit: '200' }, { suche: lang });
  const m = ersteZeile(r.text).match(/^GEKAPPT: wegen der Laenge gezeigt (\d+) von 200 geladenen Kontakten \(200 insgesamt, Treffer 1 bis (\d+)\)\. Die Liste ist nicht vollstaendig\. Weiter mit after=(\d+) \(gleiche Suche\)\.$/);
  assert(m && m[1] === m[2] && m[3] === m[1], ersteZeile(r.text));
  const zeilen = r.text.split('\n').filter(z => z.startsWith('  ['));
  assert(zeilen.length === Number(m[1]) && zeilen.every(z => /\| E-Mail: e\d+@example\.com$/.test(z)), 'Zeilen abgeschnitten oder Zahl falsch');
  assert(r.text.length < 12400, 'Laenge ' + r.text.length);
});

test('10. sort, Ausweichname value, IN als JSON-Liste, HAS_PROPERTY ohne query, leere Treffer', async () => {
  let r = await aufruf('search_deals', { property: 'amount', operator: 'GT', query: '1000', sort: '-closedate' }, { suche: leer });
  assert(JSON.stringify(suchAufrufe(r)[0].body.sorts) === '[{"propertyName":"closedate","direction":"DESCENDING"}]' && r.text.includes('Sortiert nach closedate absteigend.'), r.text);
  r = await aufruf('search_contacts', { property: 'email', operator: 'EQ', value: 'anna@example.com' }, { suche: leer });
  assert(suchAufrufe(r)[0].body.filterGroups[0].filters[0].value === 'anna@example.com', 'value nicht als query genommen');
  r = await aufruf('search_deals', { property: 'dealstage', operator: 'IN', query: '["closedwon", "presentationscheduled"]' }, { suche: leer });
  assert(JSON.stringify(suchAufrufe(r)[0].body.filterGroups[0].filters[0].values) === '["closedwon","presentationscheduled"]', JSON.stringify(suchAufrufe(r)[0].body));
  r = await aufruf('search_companies', { property: 'name' }, { suche: leer });
  assert(suchAufrufe(r)[0].body.filterGroups[0].filters[0].operator === 'HAS_PROPERTY', 'ohne query und operator: HAS_PROPERTY');
  assert(r.text === 'Unternehmen: 0, vollstaendig.\nSuche: name HAS_PROPERTY.\nKeine Unternehmen gefunden.', r.text);
  r = await aufruf('search_contacts', { query: 'Niemand' }, { suche: leer });
  assert(ersteZeile(r.text) === 'Kontakte: 0, vollstaendig.' && r.text.includes('Andere Schreibweise versuchen'), r.text);
});

test('11. list_contacts und list_deals: zuletzt geaenderte zuerst, Gesamtzahl in der ersten Zeile', async () => {
  let r = await aufruf('list_contacts', {}, { suche: viele(12) });
  const b = suchAufrufe(r)[0].body;
  assert(JSON.stringify(b.sorts) === '[{"propertyName":"lastmodifieddate","direction":"DESCENDING"}]' && !b.query && !b.filterGroups, JSON.stringify(b));
  assert(ersteZeile(r.text).startsWith('GEKAPPT: 10 von 12 Kontakten gezeigt') && r.text.split('\n')[1] === 'Alle Kontakte, zuletzt geaenderte zuerst.', r.text.slice(0, 200));
  r = await aufruf('list_deals', { limit: '5' });
  assert(suchAufrufe(r)[0].body.sorts[0].propertyName === 'hs_lastmodifieddate' && suchAufrufe(r)[0].body.limit === 5, JSON.stringify(suchAufrufe(r)[0].body));
  r = await aufruf('list_deals', { after: 'x1' });
  assert(!r.ok && r.text.includes('after nimmt die Zahl') && !r.hubspot.length && !r.text.includes('CONTAINS_TOKEN'), 'list_deals: ' + r.text);
});

start();
