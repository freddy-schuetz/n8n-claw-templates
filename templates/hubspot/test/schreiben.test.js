'use strict';
// Tests fuer HubSpot 2.0.0 (28.11.2026), schreibende Werkzeuge (fuer Katalognutzer ohne Lesemodus): Loeschen nur mit confirm=ja
// und mit dem Namen dessen, was geloescht wurde; Aendern nennt jede Eigenschaft mit altem und neuem Wert; Anlegen nennt die
// neue Kennung und was gesetzt wurde; Kennungen muessen Zahlen sein; Verknuepfungen mit den Typen von HubSpot.
// Nur erfundene Werte. Aufruf: node templates/hubspot/test/schreiben.test.js
const { aufruf, laeufer, assert } = require('./attrappe');

const schreib = r => r.hubspot.filter(x => x.method !== 'GET');
const { test, start } = laeufer();

test('1. Loeschen ohne confirm, mit nein oder leer: abgelehnt, kein Aufruf; die Meldung sagt, was zu tun ist', async () => {
  for (const [w, roh] of [['delete_contact', { contact_id: '501' }], ['delete_company', { company_id: '601', confirm: 'nein' }], ['delete_deal', { deal_id: '701', confirm: ' ' }], ['delete_ticket', { ticket_id: '801', confirm: 'vielleicht' }]]) {
    const r = await aufruf(w, roh);
    assert(!r.ok && !r.hubspot.length && /Loeschen nur mit confirm=ja\. Vorher der Person sagen, was geloescht wird \(\w+ \d+\), und ihr ausdrueckliches Ja abwarten\. Nichts wurde ausgefuehrt\.$/.test(r.text), w + ': ' + r.text);
  }
});

test('2. Loeschen mit confirm=ja: erst lesen, dann loeschen; Antwort nennt Namen und Papierkorb', async () => {
  const r = await aufruf('delete_deal', { deal_id: '701', confirm: 'JA' });
  assert(r.ok && r.hubspot.map(x => x.method).join(',') === 'GET,DELETE' && /\/crm\/v3\/objects\/deals\/701$/.test(r.hubspot[1].url), r.hubspot.map(x => x.method + ' ' + x.url).join(' | '));
  assert(r.text === 'Deal 701 (Sommerkampagne 2027, 12500 EUR) geloescht: HubSpot legt den Datensatz 90 Tage in den Papierkorb. Wiederherstellen geht nur in der HubSpot-Oberflaeche, Verknuepfungen koennen dabei verloren gehen.', r.text);
  assert(!r.daten.deals['701'], 'Deal noch da');
  const k = await aufruf('delete_contact', { contact_id: '501', confirm: 'yes' });
  assert(k.ok && k.text.startsWith('Kontakt 501 (Anna Musterfrau, anna@example.com) geloescht'), k.text);
});

test('3. Loeschen einer Kennung, die es nicht gibt: kein DELETE, ehrlich 404', async () => {
  const r = await aufruf('delete_company', { company_id: '699', confirm: 'ja' });
  assert(!r.ok && schreib(r).length === 0 && r.text === 'HubSpot delete_company: Unternehmen 699 gibt es nicht (HTTP 404). Nichts wurde ausgefuehrt.', r.text);
});

test('4. Aendern: vorher lesen, nur die geaenderten Felder schicken, Antwort mit alt -> neu (auch leer)', async () => {
  const r = await aufruf('update_deal', { deal_id: '701', amount: '13000', dealstage: 'closedwon', description: '' });
  const p = r.hubspot.find(x => x.method === 'PATCH');
  assert(r.ok && JSON.stringify(p.body) === '{"properties":{"amount":"13000","dealstage":"closedwon"}}', JSON.stringify(p && p.body));
  assert(/properties=amount%2Cdealstage$/.test(r.hubspot[0].url), r.hubspot[0].url);
  assert(r.text === 'Deal 701 geaendert: amount 12500 -> 13000; dealstage presentationscheduled -> closedwon.', r.text);
  const c = await aufruf('update_contact', { contact_id: '502', hs_lead_status: 'NEW' });
  assert(c.ok && c.text === 'Kontakt 502 geaendert: hs_lead_status (leer) -> NEW.', c.text);
});

test('5. Aendern ohne Feld, mit Namen statt Kennung, oder einer fremden Kennung: abgelehnt mit Hilfe', async () => {
  let r = await aufruf('update_company', { company_id: '601' });
  assert(!r.ok && !r.hubspot.length && r.text === 'HubSpot update_company: kein Feld zum Aendern angegeben. Moeglich: name, domain, phone, city, state, country, industry, description, numberofemployees, website. Nichts wurde ausgefuehrt.', r.text);
  r = await aufruf('update_deal', { deal_id: 'Sommerkampagne', amount: '1' });
  assert(!r.ok && !r.hubspot.length && r.text === 'HubSpot update_deal: deal_id muss die Zahl-Kennung aus HubSpot sein (etwa 12345), nicht "Sommerkampagne"; erst suchen mit search_deals. Nichts wurde ausgefuehrt.', r.text);
  r = await aufruf('update_ticket', { ticket_id: '899', subject: 'x' });
  assert(!r.ok && schreib(r).length === 0 && r.text === 'HubSpot update_ticket: Ticket 899 gibt es nicht (HTTP 404). Nichts wurde ausgefuehrt.', r.text);
});

test('6. Anlegen: Kennung und gesetzte Felder in der Antwort; Pflichtangaben fehlen: abgelehnt', async () => {
  let r = await aufruf('create_contact', { email: 'neu@example.com', firstname: 'Nina', lastname: '' });
  const p = r.hubspot.find(x => x.method === 'POST');
  assert(r.ok && JSON.stringify(p.body) === '{"properties":{"email":"neu@example.com","firstname":"Nina"}}', JSON.stringify(p.body));
  assert(/^Kontakt angelegt: \d+ \(email: neu@example\.com, firstname: Nina\)\.$/.test(r.text), r.text);
  r = await aufruf('create_contact', { phone: '123' });
  assert(!r.ok && !r.hubspot.length && r.text === 'HubSpot create_contact: Es braucht mindestens email, firstname oder lastname. Nichts wurde ausgefuehrt.', r.text);
  r = await aufruf('create_company', { city: 'Wien' });
  assert(!r.ok && /mindestens name oder domain/.test(r.text), r.text);
  r = await aufruf('create_ticket', { subject: 'Frage' });
  assert(r.ok && r.hubspot[0].body.properties.hs_pipeline_stage === '1', 'Ticket ohne Stufe: ' + JSON.stringify(r.hubspot[0].body));
});

test('7. Deal mit Verknuepfungen: Typen 3 und 5; Kennung keine Zahl: abgelehnt', async () => {
  let r = await aufruf('create_deal', { dealname: 'Herbstaktion', associated_contact_id: '501', associated_company_id: '601' });
  const b = r.hubspot[0].body;
  assert(r.ok && JSON.stringify(b.associations) === '[{"to":{"id":"501"},"types":[{"associationCategory":"HUBSPOT_DEFINED","associationTypeId":3}]},{"to":{"id":"601"},"types":[{"associationCategory":"HUBSPOT_DEFINED","associationTypeId":5}]}]', JSON.stringify(b));
  assert(/verknuepft mit contacts 501, companies 601\.$/.test(r.text), r.text);
  r = await aufruf('create_deal', { dealname: 'X', associated_contact_id: 'Anna Musterfrau' });
  assert(!r.ok && !r.hubspot.length && /associated_contact_id muss die Zahl-Kennung/.test(r.text) && /search_contacts/.test(r.text), r.text);
});

test('8. Notiz und Aufgabe: Verknuepfungstypen, Faelligkeit 09:00 Wiener Zeit, unbekannte Werte mit voller Liste', async () => {
  let r = await aufruf('create_note', { body: 'Telefonat mit Anna', associated_deal_id: '701' });
  assert(r.ok && r.hubspot[0].body.associations[0].types[0].associationTypeId === 214 && r.text.endsWith('(18 Zeichen); verknuepft mit deals 701.'), r.text);
  r = await aufruf('create_task', { subject: 'Angebot nachfassen', due_date: '05.12.2026', priority: 'high', associated_contact_id: '501' });
  const p = r.hubspot[0].body.properties;
  assert(r.ok && p.hs_timestamp === String(Date.parse('2026-12-05T08:00:00Z')) && p.hs_task_priority === 'HIGH', JSON.stringify(p));
  assert(r.hubspot[0].body.associations[0].types[0].associationTypeId === 204 && r.text.includes('faellig 05.12.2026 09:00'), r.text);
  r = await aufruf('create_task', { subject: 'X', due_date: '2026-07-01 14:15' });
  assert(r.hubspot[0].body.properties.hs_timestamp === String(Date.parse('2026-07-01T12:15:00Z')), 'Uhrzeit Sommerzeit');
  r = await aufruf('create_task', { subject: 'X', status: 'erledigt' });
  assert(!r.ok && r.text === 'HubSpot create_task: status "erledigt" gibt es nicht. Moeglich: NOT_STARTED, IN_PROGRESS, WAITING, COMPLETED, DEFERRED. Nichts wurde ausgefuehrt.', r.text);
  r = await aufruf('create_task', { subject: 'X', due_date: 'naechsten Freitag' });
  assert(!r.ok && /due_date "naechsten Freitag" ist kein Datum/.test(r.text), r.text);
});

test('9. associate_objects: v4-Pfad, Einzahl wird Mehrzahl, unbekannte Art mit der Liste aller Arten', async () => {
  let r = await aufruf('associate_objects', { from_type: 'contact', from_id: '502', to_type: 'Companies', to_id: '601' });
  assert(r.ok && r.hubspot[0].method === 'PUT' && r.hubspot[0].url === 'https://api.hubapi.com/crm/v4/objects/contacts/502/associations/default/companies/601', r.hubspot[0].url);
  assert(r.text === 'Verknuepft: Kontakt 502 mit Unternehmen 601 (Standardverknuepfung).', r.text);
  r = await aufruf('associate_objects', { from_type: 'leads', from_id: '1', to_type: 'contacts', to_id: '2' });
  assert(!r.ok && !r.hubspot.length && r.text === 'HubSpot associate_objects: Art "leads" gibt es nicht. Moeglich: contacts, companies, deals, tickets, notes, tasks. Nichts wurde ausgefuehrt.', r.text);
});

test('10. Konflikt beim Anlegen (409): Meldung von HubSpot, kein zweiter Versuch', async () => {
  const { antwort } = require('./attrappe');
  const r = await aufruf('create_contact', { email: 'anna@example.com' }, { stoerungen: [{ wenn: x => x.method === 'POST', antwort: antwort(409, { status: 'error', message: 'Contact already exists. Existing ID: 501', category: 'CONFLICT' }) }] });
  assert(!r.ok && r.hubspot.length === 1 && r.text === 'HubSpot create_contact: Konflikt bei HubSpot (HTTP 409): Contact already exists. Existing ID: 501. Nichts wurde ausgefuehrt.', r.text);
});

start();
