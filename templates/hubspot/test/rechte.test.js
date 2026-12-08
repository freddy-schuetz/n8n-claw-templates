'use strict';
// Tests fuer HubSpot 2.0.0 (28.11.2026), Zugang und Rechte: kein Schluessel hinterlegt (saubere Antwort ohne Aufruf bei
// HubSpot), 401, 403 mit dem fehlenden Recht woertlich (MISSING_SCOPES, requiredGranularScopes), fehlendes Recht bei den
// Hilfsabrufen (Namen der Zustaendigen, Stufen) als Hinweis statt Abbruch, Lesemodus (hubspot_modus) lehnt jede schreibende
// Aktion ab, bevor HubSpot gerufen wird. Nur erfundene Werte.
// Aufruf: node templates/hubspot/test/rechte.test.js
const { aufruf, antwort, rohAufruf, laeufer, assert, ersteZeile, SCHLUESSEL, SCHREIBEND } = require('./attrappe');

const fehltRecht = (liste, extra) => antwort(403, Object.assign({ status: 'error', message: "This app hasn't been granted all required scopes to make this call.",
  correlationId: 'dc49c0a8-0000', errors: liste === null ? [] : [{ message: 'One or more of the following scopes are required.', context: { requiredGranularScopes: liste } }],
  links: { scopes: 'https://developers.hubspot.com/scopes' }, category: 'MISSING_SCOPES' }, extra || {}));
const DEAL_RECHTE = ['crm.schemas.deals.read', 'crm.objects.deals.sensitive.read.v2', 'crm.objects.deals.read', 'crm.objects.deals.highly_sensitive.read.v2'];
// gueltige Aufrufe aller Schreibwerkzeuge (mit Schreibrecht ginge jeder an HubSpot)
const SCHREIB_AUFRUFE = {
  create_contact: { email: 'neu@example.com' }, update_contact: { contact_id: '501', jobtitle: 'Leitung' }, delete_contact: { contact_id: '501', confirm: 'ja' },
  create_company: { name: 'Neu GmbH' }, update_company: { company_id: '601', city: 'Wien' }, delete_company: { company_id: '601', confirm: 'ja' },
  create_deal: { dealname: 'Neu' }, update_deal: { deal_id: '701', amount: '1' }, delete_deal: { deal_id: '701', confirm: 'ja' },
  create_ticket: { subject: 'Neu' }, update_ticket: { ticket_id: '801', subject: 'Neu' }, delete_ticket: { ticket_id: '801', confirm: 'ja' },
  create_note: { body: 'Notiz' }, create_task: { subject: 'Aufgabe' }, associate_objects: { from_type: 'contacts', from_id: '501', to_type: 'companies', to_id: '601' },
};

const { test, start } = laeufer();

test('1. kein Schluessel hinterlegt: saubere Antwort, kein Aufruf bei HubSpot, Service Key empfohlen', async () => {
  for (const creds of [[], [{ cred_key: 'hubspot_pat', cred_value: '' }], [{ cred_key: 'hubspot_pat', cred_value: '   ' }], [{ cred_key: 'hubspot_modus', cred_value: 'lesen' }]]) {
    const r = await aufruf('list_owners', { limit: '1' }, { creds });
    assert(!r.ok && !r.hubspot.length, JSON.stringify(creds) + ': ' + r.text);
    assert(r.text === 'HubSpot list_owners: kein Schluessel hinterlegt (template_credentials hubspot, hubspot_pat). Empfohlen ist ein Service Key (HubSpot: Development, Keys, Service keys), ein Private-App-Token geht weiter; beide werden als Bearer geschickt. Nichts wurde ausgefuehrt.', r.text);
  }
});

test('2. Zugangsdaten nicht lesbar: ehrlich, ohne Aufruf bei HubSpot', async () => {
  const r = await aufruf('search_deals', { query: 'x' }, { credsWirft: true });
  assert(!r.ok && !r.hubspot.length && r.text.startsWith('HubSpot search_deals: die Zugangsdaten sind nicht lesbar (template_credentials: connect ECONNREFUSED'), r.text);
});

test('3. Schluessel geht als Bearer mit, auch ein Private-App-Token; Leerraum um den Wert wird entfernt', async () => {
  const r = await aufruf('list_owners', {}, { creds: [{ cred_key: 'hubspot_pat', cred_value: '  pat-na1-attrappe-2222-3333-4444-555555555555 \n' }] });
  assert(r.ok && r.hubspot[0].headers.Authorization === 'Bearer pat-na1-attrappe-2222-3333-4444-555555555555', JSON.stringify(r.hubspot[0].headers));
  assert(!r.text.includes('pat-'), 'Schluessel in der Ausgabe');
});

test('4. HTTP 401: Schluessel ungueltig, abgelaufen oder rotiert', async () => {
  const r = await aufruf('get_contact', { contact_id: '501' }, { stoerungen: [{ wenn: () => true, antwort: antwort(401, { status: 'error', message: 'Authentication credentials not found.', category: 'INVALID_AUTHENTICATION' }) }] });
  assert(!r.ok && r.text === 'HubSpot get_contact: HubSpot weist den Schluessel ab (HTTP 401): ungueltig, abgelaufen oder rotiert. Einen gueltigen Service Key in template_credentials (hubspot, hubspot_pat) hinterlegen.', r.text);
});

test('5. HTTP 403 MISSING_SCOPES bei Deals: das fehlende Recht steht woertlich vorn, die Alternativen dahinter', async () => {
  const r = await aufruf('search_deals', { query: 'Sommer' }, { stoerungen: [{ wenn: () => true, antwort: fehltRecht(DEAL_RECHTE) }] });
  assert(!r.ok && r.text.startsWith('HubSpot search_deals: dem Schluessel fehlt das Recht crm.objects.deals.read (HTTP 403); HubSpot nennt als moegliche Rechte auch crm.schemas.deals.read, crm.objects.deals.sensitive.read.v2, crm.objects.deals.highly_sensitive.read.v2. Das Recht beim Service Key ergaenzen (HubSpot: Development, Keys, Service keys, Edit) und erneut versuchen.'), r.text);
  assert(!r.text.includes('Suchoperatoren'), 'Operatorliste bei einem fehlenden Recht ist irrefuehrend');
  assert(r.hubspot.length === 1 && !r.warten.length, 'kein zweiter Versuch bei 403');
});

test('6. 403 bei Pipelines mit langer Liste: genannt wird crm.objects.deals.read, nicht das erste Recht der Liste', async () => {
  const lang = ['crm.schemas.contracts.read', 'crm.objects.owners.read', 'crm.objects.deals.read', 'crm.objects.services.read'].concat(Array.from({ length: 110 }, (_, i) => 'crm.objects.x' + i + '.read'));
  const r = await aufruf('list_pipelines', {}, { stoerungen: [{ wenn: x => /pipelines/.test(x.url), antwort: fehltRecht(lang) }] });
  assert(!r.ok && r.text.startsWith('HubSpot list_pipelines: dem Schluessel fehlt das Recht crm.objects.deals.read (HTTP 403)'), r.text);
  assert(/und 107 weitere/.test(r.text) && r.text.length < 700, 'Liste nicht gekappt: ' + r.text.length);
  const t = await aufruf('list_pipelines', { object_type: 'tickets' }, { stoerungen: [{ wenn: x => /pipelines/.test(x.url), antwort: fehltRecht(null) }] });
  assert(t.text.startsWith('HubSpot list_pipelines: dem Schluessel fehlt vermutlich das Recht tickets (HTTP 403, MISSING_SCOPES ohne Liste der Rechte)'), t.text);
});

test('7. 403 bei Kontakten ohne Liste: vermutlich crm.objects.contacts.read; anderes 403 mit der Meldung von HubSpot', async () => {
  let r = await aufruf('get_contact', { email: 'anna@example.com' }, { stoerungen: [{ wenn: () => true, antwort: fehltRecht(null) }] });
  assert(r.text.startsWith('HubSpot get_contact: dem Schluessel fehlt vermutlich das Recht crm.objects.contacts.read (HTTP 403, MISSING_SCOPES ohne Liste der Rechte)'), r.text);
  r = await aufruf('get_contact', { contact_id: '501' }, { stoerungen: [{ wenn: () => true, antwort: antwort(403, { status: 'error', message: 'This portal is locked.', category: 'PORTAL_LOCKED', correlationId: 'k-403' }) }] });
  assert(r.text === 'HubSpot get_contact: HubSpot verweigert den Zugriff (HTTP 403): This portal is locked (HubSpot-Kennung k-403).', r.text);
});

test('8. Recht fuer Zustaendige fehlt: die Liste kommt trotzdem, mit Kennungen und ehrlichem Hinweis', async () => {
  const r = await aufruf('list_deals', {}, { stoerungen: [{ wenn: x => /owners/.test(x.url), antwort: fehltRecht(['crm.objects.owners.read']), mal: 3 }] });
  assert(r.ok && r.text.includes('Zustaendig: Kennung 71') && !r.text.includes('Max Mustermann'), r.text);
  assert(r.text.includes('Hinweis: Namen der Zustaendigen nicht lesbar, gezeigt sind ihre Kennungen. Grund: dem Schluessel fehlt das Recht crm.objects.owners.read (HTTP 403).'), r.text);
  assert(r.hubspot.filter(x => /owners/.test(x.url)).length === 1, 'Zustaendige mehrfach angefragt');
});

test('9. Recht fuer Pipelines fehlt: Deals mit Kennungen der Stufen und Hinweis', async () => {
  const r = await aufruf('get_deal', { deal_id: '701' }, { stoerungen: [{ wenn: x => /pipelines/.test(x.url), antwort: fehltRecht(DEAL_RECHTE) }] });
  assert(r.ok && r.text.includes('Stufe: Kennung presentationscheduled') && r.text.includes('Hinweis: Stufennamen nicht lesbar, gezeigt sind die Kennungen der Stufen. Grund: dem Schluessel fehlt das Recht crm.objects.deals.read (HTTP 403)'), r.text);
});

test('10. Lesemodus: jede der 15 schreibenden Aktionen lehnt ab, bevor HubSpot gerufen wird; Lesen geht', async () => {
  assert(Object.keys(SCHREIB_AUFRUFE).sort().join() === SCHREIBEND.slice().sort().join(), 'Liste der Schreibwerkzeuge');
  const creds = [{ cred_key: 'hubspot_pat', cred_value: SCHLUESSEL }, { cred_key: 'hubspot_modus', cred_value: 'lesen' }];
  for (const [w, roh] of Object.entries(SCHREIB_AUFRUFE)) {
    const r = await aufruf(w, roh, { creds });
    assert(!r.ok && !r.hubspot.length, w + ': HubSpot gerufen oder nicht abgelehnt: ' + r.text);
    assert(r.text === 'HubSpot ' + w + ': Diese Installation ist auf Lesen gestellt (template_credentials hubspot, hubspot_modus = lesen). Schreibende Aktionen lehnt das Werkzeug ab, bevor es HubSpot ruft. Nichts wurde ausgefuehrt.', r.text);
  }
  const l = await aufruf('get_deal', { deal_id: '701' }, { creds });
  assert(l.ok && l.text.startsWith('Deal 701: Sommerkampagne 2027'), l.text);
});

test('11. Lesemodus auch ohne Schluessel zuerst; unlesbarer Wert gilt als lesen; LESEN mit Leerraum; schreiben und ohne Zeile schreibt', async () => {
  let r = await aufruf('create_note', { body: 'x' }, { creds: [{ cred_key: 'hubspot_modus', cred_value: 'lesen' }] });
  assert(/auf Lesen gestellt/.test(r.text), 'ohne Schluessel: ' + r.text);
  for (const wert of ['nur-lesen', '', 'read', 'ja']) {
    r = await aufruf('update_deal', { deal_id: '701', amount: '1' }, { creds: [{ cred_key: 'hubspot_pat', cred_value: SCHLUESSEL }, { cred_key: 'hubspot_modus', cred_value: wert }] });
    assert(!r.ok && !r.hubspot.length && r.text.includes('hubspot_modus nicht lesbar (weder lesen noch schreiben), deshalb gilt lesen'), JSON.stringify(wert) + ': ' + r.text);
  }
  r = await aufruf('update_deal', { deal_id: '701', amount: '1' }, { creds: [{ cred_key: 'hubspot_pat', cred_value: SCHLUESSEL }, { cred_key: 'hubspot_modus', cred_value: ' LESEN ' }] });
  assert(!r.ok && r.text.includes('hubspot_modus = lesen'), r.text);
  r = await aufruf('update_deal', { deal_id: '701', amount: '1' }, { creds: [{ cred_key: 'hubspot_pat', cred_value: SCHLUESSEL }, { cred_key: 'hubspot_modus', cred_value: 'schreiben' }] });
  assert(r.ok && r.text === 'Deal 701 geaendert: amount 12500 -> 1.', r.text);
  r = await aufruf('update_deal', { deal_id: '701', amount: '2' });
  assert(r.ok, 'ohne Zeile: ' + r.text);
});

test('12. unbekannte Aktion: Liste aller 31 (seit 2.2.0), ohne Datenbank und ohne HubSpot', async () => {
  const r = await rohAufruf({ action: 'list_companies', query: {} });
  assert(r.json.error && r.json.error.startsWith('Unbekannte Aktion "list_companies". Vorhanden: list_contacts, search_contacts,') && r.json.error.split(', ').length === 31, r.json.error);
  assert(!r.log.length, 'Aufrufe: ' + r.log.length);
});

test('13. kein Schluessel und keine Kennung im Text einer Antwort oder eines Fehlers', async () => {
  for (const [w, roh, opt] of [['list_deals', {}, {}], ['get_contact', { contact_id: '501' }, {}], ['search_deals', { query: 'x' }, { stoerungen: [{ wenn: () => true, antwort: fehltRecht(DEAL_RECHTE) }] }]]) {
    const r = await aufruf(w, roh, opt);
    assert(!r.text.includes(SCHLUESSEL) && !/Bearer/.test(r.text), w + ': Schluessel im Text');
  }
});

start();
