'use strict';
// Tests fuer HubSpot 2.0.0 (28.11.2026), Ausgabe und Eingabe: je Objekt eine Zeile, Zustaendige mit Namen (auch deaktivierte),
// Stufen mit Namen, Datum in Wiener Ortszeit, personenbezogene Felder nur wo gefragt (Telefon nur get_contact), leere Werte
// zaehlen als nicht gesetzt, das Objekt query eines Werkzeugs ohne eigenes Feld query stoert nicht, zusaetzliche Eigenschaften,
// Verknuepfungen mit Namen und Bezeichnung, Pipelines, Zustaendige. Nur erfundene Werte.
// Aufruf: node templates/hubspot/test/ausgabe.test.js
const { aufruf, rohAufruf, laeufer, assert, ersteZeile, STRICHE } = require('./attrappe');

const { test, start } = laeufer();

test('1. Kontaktzeilen: Name, Firma, Rolle, E-Mail, Zustaendig; nie Telefon oder Mobil in einer Liste', async () => {
  for (const [w, roh] of [['search_contacts', { query: 'Muster' }], ['list_contacts', {}], ['list_associations', { from_type: 'companies', from_id: '601', to_type: 'contacts' }]]) {
    const r = await aufruf(w, roh);
    assert(r.ok && r.text.includes('  [501] Anna Musterfrau | Firma: Beispiel GmbH | Rolle: Marketingleitung | E-Mail: anna@example.com | Zustaendig: Max Mustermann'), w + ': ' + r.text);
    assert(!r.text.includes('+43') && !/Telefon|Mobil/.test(r.text), w + ': Telefon in der Liste');
  }
});

test('2. get_contact zeigt Telefon und Mobil, Zustaendige mit Namen, Datum in Wiener Zeit', async () => {
  const r = await aufruf('get_contact', { contact_id: '501' });
  assert(r.ok && r.text.split('\n')[0] === 'Kontakt 501: Anna Musterfrau', r.text);
  for (const z of ['Telefon: +43 662 000000', 'Mobil: +43 660 0000000', 'Zustaendig: Max Mustermann', 'Angelegt: 01.02.2026 10:00', 'Geaendert: 20.11.2026 15:30', 'Lebenszyklus: customer'])
    assert(r.text.includes(z), 'fehlt: ' + z + '\n' + r.text);
});

test('3. Deals: Stufe mit Namen und Pipeline (zwei Pipelines), Abschluss in Wiener Zeit (31.12. 23:30 UTC ist der 01.01.)', async () => {
  const r = await aufruf('list_deals', {});
  assert(r.text.includes('  [701] Sommerkampagne 2027 | Betrag: 12500 EUR | Stufe: Praesentation geplant (Pipeline Vertriebspipeline) | Abschluss: 01.01.2027 | Zustaendig: Max Mustermann'), r.text);
  const eine = await aufruf('get_deal', { deal_id: '701' }, { daten: d => { d.pipelines.deals = d.pipelines.deals.slice(0, 1); } });
  assert(eine.text.includes('Stufe: Praesentation geplant\n'), 'mit einer Pipeline ohne Zusatz: ' + eine.text);
});

test('4. deaktivierte Zustaendige: zweiter Abruf mit archived=true, Name mit (deaktiviert); unbekannte: Kennung', async () => {
  const r = await aufruf('list_deals', {});
  const o = r.hubspot.filter(x => /owners/.test(x.url));
  assert(o.length === 2 && /archived=true/.test(o[1].url) && r.text.includes('Zustaendig: Otto Normal (deaktiviert)'), o.map(x => x.url).join(' | ') + '\n' + r.text);
  const u = await aufruf('get_deal', { deal_id: '701' }, { daten: d => { d.deals['701'].hubspot_owner_id = '99'; } });
  assert(u.text.includes('Zustaendig: Kennung 99'), u.text);
  const ohne = await aufruf('search_companies', { query: 'Beispiel' }, { daten: d => { delete d.companies['601'].hubspot_owner_id; } });
  assert(!ohne.hubspot.some(x => /owners/.test(x.url)) && !ohne.text.includes('Zustaendig'), 'ohne Zustaendige kein Abruf');
});

test('5. Datum: Sommerzeit, reines Datum bleibt der Tag, Millisekunden, unlesbar bleibt Text', async () => {
  const datum = async (wert) => (await aufruf('get_deal', { deal_id: '701' }, { daten: d => { d.deals['701'].closedate = wert; d.deals['701'].createdate = wert; } })).text;
  let t = await datum('2026-07-01T08:00:00.000Z');
  assert(t.includes('Abschluss: 01.07.2026') && t.includes('Angelegt: 01.07.2026 10:00'), t);
  t = await datum('2026-12-31');
  assert(t.includes('Abschluss: 31.12.2026') && t.includes('Angelegt: 31.12.2026\n'), t);
  t = await datum('1767222000000');
  assert(t.includes('Abschluss: 01.01.2026') && t.includes('Angelegt: 01.01.2026 00:00'), t);
  t = await datum('bald');
  assert(t.includes('Abschluss: bald'), t);
});

test('6. get_deal: verknuepfte Kontakte und Unternehmen mit Namen; mehr als 10 mit Hinweis auf list_associations', async () => {
  let r = await aufruf('get_deal', { deal_id: '701' });
  assert(r.text.includes('Kontakte (1): [501] Anna Musterfrau, anna@example.com') && r.text.includes('Unternehmen (1): [601] Beispiel GmbH, beispiel.example'), r.text);
  r = await aufruf('get_deal', { deal_id: '701' }, { daten: d => {
    for (let i = 0; i < 12; i++) d.contacts[String(5100 + i)] = { firstname: 'Kontakt', lastname: String(i), email: 'k' + i + '@example.com' };
    d.verknuepfungen['deals/701/contacts'] = Array.from({ length: 12 }, (_, i) => ({ toObjectId: 5100 + i }));
  } });
  const b = r.hubspot.find(x => /contacts\/batch\/read/.test(x.url));
  assert(b.body.inputs.length === 10 && r.text.includes('Kontakte (12): [5100] Kontakt 0, k0@example.com') && r.text.includes('| und 2 weitere (alle mit list_associations)'), r.text);
});

test('7. leere Werte zaehlen als nicht gesetzt; Leerraum zaehlt als leer', async () => {
  let r = await aufruf('get_contact', { contact_id: '   ', email: '' });
  assert(!r.ok && !r.hubspot.length && r.text === 'HubSpot get_contact: contact_id oder email fehlt. Nichts wurde ausgefuehrt.', r.text);
  r = await aufruf('search_contacts', { query: '  ', property: '', operator: '' });
  assert(!r.ok && r.text.includes('Es fehlt query (Suchtext) oder property'), r.text);
  r = await aufruf('get_contact', { contact_id: ' 501 ' });
  assert(r.ok && /\/contacts\/501\?/.test(r.hubspot[0].url), 'Leerraum um die Kennung: ' + r.hubspot[0].url);
  r = await aufruf('update_deal', { deal_id: '701', amount: '', dealname: ' Neuer Name ' });
  assert(r.ok && JSON.stringify(r.hubspot.find(x => x.method === 'PATCH').body) === '{"properties":{"dealname":"Neuer Name"}}', 'leerer Betrag mitgeschickt');
});

test('8. rohe Argumente als Objekt query (Werkzeug ohne Feld query) werden verworfen; Zahlen kommen als Text an', async () => {
  let r = await rohAufruf({ action: 'list_owners', query: { limit: '1' }, limit: '1', after: '', email: '' });
  assert(r.json.result && ersteZeile(r.json.result).startsWith('GEKAPPT: 1 Zustaendige gezeigt'), JSON.stringify(r.json));
  r = await rohAufruf({ action: 'list_owners', query: { limit: 1 }, limit: 1, after: null, email: undefined });
  assert(r.json.result && /owners\?limit=1$/.test(r.log.find(x => /owners/.test(x.url)).url), 'Zahl als limit');
});

test('9. properties: weitere Felder am Ende; unlesbare Namen oder zu viele: abgelehnt ohne Aufruf', async () => {
  let r = await aufruf('get_contact', { contact_id: '501', properties: 'city, hs_unbekannt' });
  assert(r.ok && r.text.includes('\nWeitere Eigenschaften:\n  city: Salzburg\n  hs_unbekannt: (leer oder unbekannt)'), r.text);
  assert(/properties=[^&]*city%2Chs_unbekannt/.test(r.hubspot[0].url), r.hubspot[0].url);
  r = await aufruf('get_company', { company_id: '601', properties: 'Stadt (Ort)' });
  assert(!r.ok && !r.hubspot.length && r.text.includes('properties nimmt interne Namen'), r.text);
  r = await aufruf('get_deal', { deal_id: '701', properties: Array.from({ length: 21 }, (_, i) => 'p' + i).join(',') });
  assert(!r.ok && r.text.includes('hoechstens 20 Eigenschaften auf einmal (21 angegeben)'), r.text);
});

test('10. lange Einzelausgabe beginnt mit GEKUERZT und der Laenge', async () => {
  const r = await aufruf('get_deal', { deal_id: '701', properties: Array.from({ length: 20 }, (_, i) => 'lang' + i).join(',') },
    { daten: d => { for (let i = 0; i < 20; i++) d.deals['701']['lang' + i] = ('Wort' + i + ' ').repeat(80); } });
  assert(r.ok && /^GEKUERZT: Ausgabe nach \d+ von \d+ Zeichen abgeschnitten\.\nDeal 701: Sommerkampagne 2027/.test(r.text) && r.text.length < 6200, r.text.slice(0, 120));
});

test('11. get_* mit 404: ehrlich, mit dem passenden Suchwerkzeug', async () => {
  let r = await aufruf('get_deal', { deal_id: '799' });
  assert(r.text === 'HubSpot get_deal: kein Deal mit der Kennung 799 (HTTP 404). Mit search_deals nach dem Namen suchen.', r.text);
  r = await aufruf('get_contact', { email: 'niemand@example.com' });
  assert(r.text === 'HubSpot get_contact: kein Kontakt mit der E-Mail-Adresse niemand@example.com (HTTP 404). Mit search_contacts nach dem Namen suchen.', r.text);
  r = await aufruf('get_contact', { email: 'keine-adresse' });
  assert(!r.ok && !r.hubspot.length && /ist keine E-Mail-Adresse/.test(r.text), r.text);
});

test('12. list_associations: Bezeichnungen (Standard, eigene), leere Verknuepfung, Blaettern mit after', async () => {
  let r = await aufruf('list_associations', { from_type: 'company', from_id: '601', to_type: 'contact', limit: '1' });
  assert(r.ok && ersteZeile(r.text) === 'GEKAPPT: 1 Kontakte gezeigt, es gibt weitere. Die Liste ist nicht vollstaendig. Weiter mit after=1. Oder limit bis 100.', ersteZeile(r.text));
  assert(r.text.includes('| Verknuepfung: Standard, Hauptkontakt') && /\/crm\/v4\/objects\/companies\/601\/associations\/contacts\?limit=1$/.test(r.hubspot[0].url), r.text);
  r = await aufruf('list_associations', { from_type: 'deals', from_id: '702', to_type: 'contacts' });
  assert(r.text === 'Kontakte: 0, vollstaendig.\nDeal 702 ist mit keinem Datensatz der Art contacts verknuepft.', r.text);
  r = await aufruf('list_associations', { from_type: 'deals', from_id: '701', to_type: 'firmen' });
  assert(!r.ok && r.text.includes('Moeglich: contacts, companies, deals, tickets, notes, tasks.'), r.text);
});

test('13. list_pipelines: Stufen in Reihenfolge mit Wahrscheinlichkeit, archivierte gezaehlt; Tickets offen oder geschlossen', async () => {
  let r = await aufruf('list_pipelines', {});
  assert(r.text.startsWith('Pipelines fuer Deals: 2, vollstaendig. Archivierte nicht gezeigt: 1.\nPipeline Vertriebspipeline (Kennung default):\n  Stufe: Termin vereinbart (Kennung appointmentscheduled, Wahrscheinlichkeit 20 %)'), r.text);
  assert(!r.text.includes('Alte Stufe'), 'archivierte Stufe gezeigt');
  r = await aufruf('list_pipelines', { object_type: 'ticket' });
  assert(r.text.includes('Stufe: Neu (Kennung 1, offen)') && r.text.includes('Stufe: Geschlossen (Kennung 4, geschlossen)'), r.text);
  r = await aufruf('list_pipelines', { object_type: 'contacts' });
  assert(!r.ok && r.text.includes('hat keine Pipelines. Moeglich: deals, tickets.'), r.text);
});

test('14. list_owners: Name, E-Mail, Teams; Suche nach E-Mail; niemand gefunden', async () => {
  let r = await aufruf('list_owners', {});
  assert(r.text === 'Zustaendige: 2, vollstaendig.\n  [71] Max Mustermann | E-Mail: max@example.com | Teams: Vertrieb\n  [72] Erika Musterfrau | E-Mail: erika@example.com\n', JSON.stringify(r.text));
  r = await aufruf('list_owners', { email: 'erika@example.com' });
  assert(/email=erika%40example\.com/.test(r.hubspot[0].url) && r.text.includes('[72] Erika Musterfrau'), r.text);
  r = await aufruf('list_owners', { email: 'nie@example.com' });
  assert(r.text === 'Zustaendige: 0, vollstaendig.\nNiemand mit der E-Mail-Adresse nie@example.com.', r.text);
});

test('15. kein Gedankenstrich in Antworten und Fehlern', async () => {
  for (const [w, roh] of [['list_deals', {}], ['get_deal', { deal_id: '701' }], ['search_contacts', { property: 'x', operator: 'NOPE', query: '1' }], ['delete_deal', { deal_id: '701' }], ['list_pipelines', {}]]) {
    const r = await aufruf(w, roh);
    assert(!STRICHE.test(r.text), w + ': Gedankenstrich');
  }
});

start();
