'use strict';
// Tests fuer HubSpot 2.1.0 (02.12.2026), angepinnte Notizen: get_contact, get_company, search_contacts und search_companies
// fragen hs_pinned_engagement_id mit an und lesen die angepinnten Notizen in EINEM zusaetzlichen Aufruf (POST
// notes/batch/read, hs_note_body und hs_timestamp, ein Versuch, 10 s). HTML wird Text (rund 300 Zeichen), das Datum Wiener
// Zeit. Eine angepinnte Aktivitaet, die keine Notiz ist, gibt nur einen kurzen Hinweis; ein Fehler beim Lesen der Notizen
// laesst die eigentliche Antwort vollstaendig und haengt eine ehrliche Zeile an. Alle anderen Werkzeuge bleiben, wie sie
// sind; der Server-Workflow ist gegen 2.0.0 (7cf6a62) unveraendert. Nur erfundene Werte.
// Aufruf: node templates/hubspot/test/notizen.test.js
const path = require('path');
const { execFileSync } = require('child_process');
const { WF, aufruf, antwort, laeufer, assert, STRICHE } = require('./attrappe');

const { test, start } = laeufer();
const NOTIZEN = /\/crm\/v3\/objects\/notes\/batch\/read$/;
const notizAufrufe = r => r.hubspot.filter(x => NOTIZEN.test(x.url));
const zu = muster => x => muster.test(x.url);
const ANNA = '  [501] Anna Musterfrau | Firma: Beispiel GmbH | Rolle: Marketingleitung | E-Mail: anna@example.com | Zustaendig: Max Mustermann';
const KEINE = 'Angepinnte Aktivitaet: keine lesbare Notiz (Anrufe, E-Mails, Aufgaben und Termine zeigt dieses Werkzeug nicht).';
// 14.03.2025 23:30 UTC ist in Wien schon der 15.03.2025 (Winterzeit, UTC+1)
const angepinnt = d => {
  d.contacts['501'].hs_pinned_engagement_id = '9001';
  d.companies['601'].hs_pinned_engagement_id = '9002';
  d.notes['9001'] = { hs_note_body: '<div style="" dir="auto" data-top-level="true"><p style="margin:0;">Hat das Unternehmen verlassen.</p></div>',
    hs_timestamp: '2025-03-14T23:30:00.000Z' };
  d.notes['9002'] = { hs_note_body: '<p>Ansprechperson in Karenz bis Ende 2027</p>', hs_timestamp: '2026-06-01T08:00:00.000Z' };
};

test('1. search_contacts: Zeile Angepinnte Notiz (Datum in Wiener Zeit) unter dem Treffer; ein Aufruf notes/batch/read mit hs_note_body und hs_timestamp', async () => {
  const r = await aufruf('search_contacts', { query: 'Muster' }, { daten: angepinnt });
  assert(r.ok && r.text.includes(ANNA + '\n    Angepinnte Notiz (15.03.2025): Hat das Unternehmen verlassen.\n  [502] Bernd Beispiel'), r.text);
  assert((r.text.match(/Angepinnte/g) || []).length === 1, 'nur Anna hat eine angepinnte Notiz: ' + r.text);
  const s = r.hubspot.find(x => /contacts\/search$/.test(x.url));
  assert(s.body.properties.includes('hs_pinned_engagement_id') && !s.body.properties.includes('phone'), JSON.stringify(s.body.properties));
  const n = notizAufrufe(r);
  assert(n.length === 1 && n[0].method === 'POST' && JSON.stringify(n[0].body) === '{"inputs":[{"id":"9001"}],"properties":["hs_note_body","hs_timestamp"]}', JSON.stringify(n));
  assert(n[0].timeout === 10000 && n[0].headers.Authorization && n[0].headers['Content-Type'] === 'application/json', 'Zeitgrenze oder Koepfe: ' + JSON.stringify(n[0]));
  assert(r.hubspot.length === 3 && r.hubspot[2] === n[0], 'Suche, Zustaendige, Notizen: ' + r.hubspot.map(x => x.method + ' ' + x.url).join(' | '));
});

test('2. get_contact und get_company: die Zeile steht direkt unter dem Namen; search_companies unter dem Treffer', async () => {
  let r = await aufruf('get_contact', { contact_id: '501' }, { daten: angepinnt });
  assert(r.ok && r.text.startsWith('Kontakt 501: Anna Musterfrau\nAngepinnte Notiz (15.03.2025): Hat das Unternehmen verlassen.\nFirma: Beispiel GmbH\n'), r.text);
  assert(/properties=[^&]*hs_pinned_engagement_id/.test(r.hubspot[0].url) && notizAufrufe(r).length === 1 && r.text.includes('Telefon: +43 662 000000'), r.hubspot[0].url);
  r = await aufruf('get_contact', { email: 'anna@example.com' }, { daten: angepinnt });
  assert(r.ok && r.text.split('\n')[1] === 'Angepinnte Notiz (15.03.2025): Hat das Unternehmen verlassen.', 'per E-Mail: ' + r.text);
  r = await aufruf('get_company', { company_id: '601' }, { daten: angepinnt });
  assert(r.ok && r.text.startsWith('Unternehmen 601: Beispiel GmbH\nAngepinnte Notiz (01.06.2026): Ansprechperson in Karenz bis Ende 2027\nDomain: beispiel.example\n'), r.text);
  assert(/properties=[^&]*hs_pinned_engagement_id/.test(r.hubspot[0].url) && JSON.stringify(notizAufrufe(r)[0].body.inputs) === '[{"id":"9002"}]', r.hubspot[0].url);
  r = await aufruf('search_companies', { query: 'Beispiel' }, { daten: angepinnt });
  assert(r.ok && /\n  \[601\] Beispiel GmbH \| [^\n]*\n    Angepinnte Notiz \(01\.06\.2026\): Ansprechperson in Karenz bis Ende 2027\n/.test(r.text), r.text);
});

test('3. HTML-Notiz: Tags, Stil, Kommentar und Entitaeten werden Text, Leerraum zusammengefasst; lang: rund 300 Zeichen am Wortende mit ...', async () => {
  const html = '<style>p { color: red; }</style><!-- intern --><p>Neue&nbsp;Adresse:&nbsp; Stra&szlig;e&nbsp;1,<br/>5020&#160;Salzburg</p>'
    + '<ul><li>R&uuml;ckruf &amp; Termin</li><li>&#x00DC;bergabe &lt;Team&gt; &quot;Vertrieb&quot;</li></ul>\n\t<p>  Ende &unbekannt; </p>';
  let r = await aufruf('get_contact', { contact_id: '501' }, { daten: d => { d.contacts['501'].hs_pinned_engagement_id = '9001'; d.notes['9001'] = { hs_note_body: html, hs_timestamp: '1767222000000' }; } });
  const soll = 'Angepinnte Notiz (01.01.2026): Neue Adresse: Stra\u00dfe 1, 5020 Salzburg R\u00fcckruf & Termin \u00dcbergabe <Team> "Vertrieb" Ende &unbekannt;';
  assert(r.ok && r.text.split('\n')[1] === soll, JSON.stringify(r.text.split('\n')[1]) + '\nsoll ' + JSON.stringify(soll));
  const lang = '<p>' + Array.from({ length: 120 }, (_, i) => 'Wort' + i).join(' ') + '</p>';
  r = await aufruf('search_contacts', { query: 'x' }, { daten: d => { d.contacts['501'].hs_pinned_engagement_id = '9001'; d.notes['9001'] = { hs_note_body: lang, hs_timestamp: '2026-11-30T10:00:00Z' }; } });
  const z = r.text.split('\n').find(x => x.startsWith('    Angepinnte Notiz'));
  const text = z.slice('    Angepinnte Notiz (30.11.2026): '.length);
  assert(text.length <= 300 && text.length >= 250 && text.endsWith('...') && /^Wort0 Wort1 Wort2 /.test(text) && /Wort\d+\.\.\.$/.test(text), text.length + ': ' + text);
  r = await aufruf('get_contact', { contact_id: '501' }, { daten: d => { d.contacts['501'].hs_pinned_engagement_id = '9001'; d.notes['9001'] = { hs_note_body: '<p> </p>' }; } });
  assert(r.ok && r.text.split('\n')[1] === 'Angepinnte Notiz: (ohne Text)', 'leer und ohne Datum: ' + r.text.split('\n')[1]);
  r = await aufruf('get_contact', { contact_id: '501' }, { daten: d => { d.contacts['501'].hs_pinned_engagement_id = '9001'; d.notes['9001'] = { hs_note_body: 'Nur Text, ohne HTML', hs_timestamp: '2026-07-01T22:30:00Z' }; } });
  assert(r.ok && r.text.split('\n')[1] === 'Angepinnte Notiz (02.07.2026): Nur Text, ohne HTML', 'Sommerzeit: ' + r.text.split('\n')[1]);
});

test('4. keine Notiz: ohne angepinnte Aktivitaet kein zusaetzlicher Aufruf und keine Zeile (alle vier Werkzeuge)', async () => {
  for (const [w, roh] of [['search_contacts', { query: 'Muster' }], ['search_companies', { query: 'Beispiel' }], ['get_contact', { contact_id: '501' }], ['get_company', { company_id: '601' }]]) {
    const r = await aufruf(w, roh);
    assert(r.ok && !notizAufrufe(r).length && !/Angepinnt/.test(r.text) && !/Hinweis/.test(r.text), w + ': ' + r.text);
  }
  const leer = await aufruf('get_contact', { contact_id: '501' }, { daten: d => { d.contacts['501'].hs_pinned_engagement_id = ''; } });
  const kaputt = await aufruf('get_contact', { contact_id: '501' }, { daten: d => { d.contacts['501'].hs_pinned_engagement_id = 'abc'; } });
  assert(!notizAufrufe(leer).length && !notizAufrufe(kaputt).length && !/Angepinnt/.test(leer.text + kaputt.text), 'leere oder unlesbare Kennung');
});

test('5. die anderen Werkzeuge bleiben: kein hs_pinned_engagement_id, kein Notizaufruf, auch wenn etwas angepinnt ist', async () => {
  for (const [w, roh] of [['list_contacts', {}], ['list_deals', {}], ['search_deals', { query: 'x' }], ['get_deal', { deal_id: '701' }],
    ['list_associations', { from_type: 'companies', from_id: '601', to_type: 'contacts' }], ['search_tickets', { query: 'x' }]]) {
    const r = await aufruf(w, roh, { daten: angepinnt });
    assert(r.ok && !notizAufrufe(r).length && !/Angepinnt/.test(r.text) && !JSON.stringify(r.hubspot.map(x => [x.url, x.body])).includes('hs_pinned_engagement_id'), w + ': ' + r.text);
  }
});

test('6. Aktivitaet ohne Notiz (Anruf, E-Mail, Aufgabe, Termin): kurzer Hinweis, nie geraten; 200 ohne Treffer, 207 mit Fehlerliste, 404', async () => {
  const fremd = d => { d.contacts['501'].hs_pinned_engagement_id = '7777'; };
  const varianten = [['200', null],
    ['207', antwort(207, { status: 'COMPLETE', results: [], numErrors: 1, errors: [{ status: 'error', category: 'OBJECT_NOT_FOUND', message: 'Could not get some NOTE objects, they may be deleted or not exist. Check that ids are valid.', context: { ids: ['7777'] } }] })],
    ['404', antwort(404, { status: 'error', message: 'Object not found.', category: 'OBJECT_NOT_FOUND' })]];
  for (const [name, a] of varianten) {
    for (const [w, roh, vor] of [['search_contacts', { query: 'Muster' }, ANNA + '\n    '], ['get_contact', { contact_id: '501' }, 'Kontakt 501: Anna Musterfrau\n']]) {
      const r = await aufruf(w, roh, { daten: fremd, stoerungen: a ? [{ wenn: zu(NOTIZEN), antwort: a }] : [] });
      assert(r.ok && r.text.includes(vor + KEINE) && !r.text.includes('Angepinnte Notiz') && !/Hinweis/.test(r.text), name + ' ' + w + ': ' + r.text);
      assert(notizAufrufe(r).length === 1 && !r.warten.length, name + ' ' + w + ': genau ein Aufruf, keine Wartezeit');
    }
  }
  const r = await aufruf('search_contacts', { query: 'Muster' }, { daten: d => { angepinnt(d); d.contacts['502'].hs_pinned_engagement_id = '7777'; } });
  assert(r.text.includes(ANNA + '\n    Angepinnte Notiz (15.03.2025)') && /\n  \[502\] Bernd Beispiel [^\n]*\n    Angepinnte Aktivitaet: keine lesbare Notiz/.test(r.text), r.text);
  assert(JSON.stringify(notizAufrufe(r).map(x => x.body.inputs)) === '[[{"id":"9001"},{"id":"7777"}]]', 'beide Kennungen in EINEM Aufruf');
  assert(!/\b(ist|war) (ein|eine) (Anruf|E-Mail|Aufgabe|Termin)\b/.test(r.text), 'geraten: ' + r.text);
});

test('7. Fehler beim Lesen der Notizen (403, 429, 5xx, Zeitueberschreitung): Antwort vollstaendig, eine ehrliche Zeile, kein zweiter Versuch', async () => {
  const faelle = [
    ['403', { antwort: antwort(403, { status: 'error', message: 'This app hasn\'t been granted all required scopes to make this call.', category: 'MISSING_SCOPES', errors: [{ message: 'One or more of the following scopes are required.', context: { requiredGranularScopes: ['crm.objects.contacts.read'] } }] }) },
      'dem Schluessel fehlt das Recht crm.objects.contacts.read (HTTP 403)'],
    ['429', { antwort: antwort(429, { status: 'error', message: 'You have reached your ten_secondly_rolling limit.', policyName: 'TEN_SECONDLY_ROLLING' }, { 'X-HubSpot-RateLimit-Interval-Milliseconds': '10000' }) }, 'HubSpot drosselt (HTTP 429)'],
    ['502', { antwort: antwort(502, { message: 'Bad Gateway' }) }, 'HubSpot-Fehler (HTTP 502): Bad Gateway'],
    ['503', { antwort: antwort(503, '') }, 'HubSpot-Fehler (HTTP 503)'],
    ['Zeit', { wirft: 'timeout of 10000ms exceeded' }, 'HubSpot nicht erreichbar (timeout of 10000ms exceeded)'],
    ['Netz', { wirft: 'getaddrinfo ENOTFOUND api.hubapi.com' }, 'HubSpot nicht erreichbar (getaddrinfo ENOTFOUND api.hubapi.com)']];
  for (const [name, s, grund] of faelle) {
    let r = await aufruf('get_contact', { contact_id: '501' }, { daten: angepinnt, stoerungen: [Object.assign({ wenn: zu(NOTIZEN), mal: 5 }, s)] });
    const z = r.text.split('\n');
    assert(r.ok && z[0] === 'Kontakt 501: Anna Musterfrau' && z[1] === 'Firma: Beispiel GmbH' && r.text.includes('Mobil: +43 660 0000000') && r.text.includes('Geaendert: 20.11.2026 15:30'), name + ': ' + r.text);
    assert(z[z.length - 1].startsWith('Hinweis: angepinnte Notiz nicht lesbar; die uebrige Antwort ist davon nicht betroffen. Grund: ') && z[z.length - 1].includes(grund), name + ': ' + z[z.length - 1]);
    assert(!r.text.includes('Angepinnte') && notizAufrufe(r).length === 1 && !r.warten.length, name + ': ein Versuch, keine Wartezeit, keine Notizzeile ' + JSON.stringify(r.warten));
    r = await aufruf('search_contacts', { query: 'Muster' }, { daten: d => { angepinnt(d); d.contacts['502'].hs_pinned_engagement_id = '7777'; }, stoerungen: [Object.assign({ wenn: zu(NOTIZEN), mal: 5 }, s)] });
    assert(r.ok && r.text.startsWith('Kontakte: 2, vollstaendig.\n') && r.text.includes(ANNA + '\n  [502] Bernd Beispiel'), name + ' Suche: ' + r.text);
    assert(r.text.includes('\nHinweis: angepinnte Notizen nicht lesbar (2 Treffer mit Anpinnung); die uebrige Antwort ist davon nicht betroffen. Grund: ') && r.text.includes(grund)
      && notizAufrufe(r).length === 1 && !r.warten.length && !/Angepinnt/.test(r.text), name + ' Suche: ' + r.text);
  }
});

test('8. EIN Aufruf fuer alle Treffer: doppelte Kennungen einmal, hoechstens 100 Kennungen, der Rest mit Hinweis', async () => {
  let r = await aufruf('search_contacts', { query: 'Muster' }, { daten: d => { angepinnt(d); d.contacts['502'].hs_pinned_engagement_id = '9001'; } });
  assert(JSON.stringify(notizAufrufe(r).map(x => x.body.inputs)) === '[[{"id":"9001"}]]' && (r.text.match(/Angepinnte Notiz \(15\.03\.2025\)/g) || []).length === 2, r.text);
  const viele = (typ, body) => ({ total: 150, results: Array.from({ length: body.limit }, (_, i) => ({ id: String(30000 + i), properties: { firstname: 'P', lastname: String(i), hs_pinned_engagement_id: String(50000 + i) } })) });
  r = await aufruf('search_contacts', { query: 'P', limit: '150' }, { suche: viele, daten: d => { d.notes['50000'] = { hs_note_body: 'Erste', hs_timestamp: '2026-01-02T10:00:00Z' }; } });
  const n = notizAufrufe(r);
  assert(n.length === 1 && n[0].body.inputs.length === 100 && n[0].body.inputs[0].id === '50000' && n[0].body.inputs[99].id === '50099', JSON.stringify(n.map(x => x.body.inputs.length)));
  assert(r.ok && r.text.includes('[30000] P 0\n    Angepinnte Notiz (02.01.2026): Erste') && r.text.includes('\nHinweis: angepinnte Notizen nur fuer die ersten 100 Treffer mit Anpinnung gelesen; die uebrigen einzeln mit get_contact.'), r.text.slice(0, 400));
  r = await aufruf('search_companies', { query: 'x', limit: '150' }, { suche: viele });
  assert(r.text.includes('die uebrigen einzeln mit get_company.'), 'Unternehmen: get_company');
});

test('9. Lesemodus und Sperren bleiben: Notizen lesen geht im Lesemodus, Schreiben bleibt abgelehnt, nie ein Schreibaufruf', async () => {
  const lesen = [{ cred_key: 'hubspot_pat', cred_value: 'pat-eu1-attrappe-0000-1111-2222-333333333333' }, { cred_key: 'hubspot_modus', cred_value: 'lesen' }];
  let r = await aufruf('search_contacts', { query: 'Muster' }, { creds: lesen, daten: angepinnt });
  assert(r.ok && r.text.includes('Angepinnte Notiz (15.03.2025)'), 'Lesemodus: ' + r.text);
  for (const [w, roh] of [['create_note', { body: 'x', associated_contact_id: '501' }], ['update_contact', { contact_id: '501', jobtitle: 'x' }], ['delete_contact', { contact_id: '501', confirm: 'ja' }]]) {
    r = await aufruf(w, roh, { creds: lesen, daten: angepinnt });
    assert(!r.ok && !r.hubspot.length && r.text.includes('auf Lesen gestellt'), w + ': ' + r.text);
  }
  for (const [w, roh] of [['search_contacts', { query: 'Muster' }], ['search_companies', { query: 'x' }], ['get_contact', { contact_id: '501' }], ['get_company', { company_id: '601' }]]) {
    r = await aufruf(w, roh, { daten: angepinnt });
    const schreib = r.hubspot.filter(x => x.method !== 'GET' && !/\/search$|\/batch\/read$/.test(x.url));
    assert(!schreib.length, w + ': Schreibaufruf ' + JSON.stringify(schreib.map(x => x.method + ' ' + x.url)));
  }
});

test('10. kein Gedankenstrich und kein HTML in den neuen Zeilen; Code reines ASCII', async () => {
  for (const [w, roh, opt] of [['search_contacts', { query: 'Muster' }, { daten: d => { angepinnt(d); d.contacts['502'].hs_pinned_engagement_id = '7777'; } }],
    ['get_contact', { contact_id: '501' }, { daten: angepinnt, stoerungen: [{ wenn: zu(NOTIZEN), wirft: 'timeout of 10000ms exceeded' }] }]]) {
    const r = await aufruf(w, roh, opt);
    assert(!STRICHE.test(r.text) && !/<\/?(p|div)\b|&nbsp;/.test(r.text), w + ': ' + r.text);
  }
  const code = WF.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) > 127) throw new Error('Code nicht ASCII an Stelle ' + i);
  assert(/HubSpot CRM 2\.(1|2)\.0/.test(code.split('\n')[0]), 'Kopfzeile 2.1.0 oder 2.2.0');
});

test('11. gegen 2.0.0 (7cf6a62): der Server-Workflow ist unveraendert, im Sub nur der Code von HubSpot Logic', async () => {
  let alt;
  try {
    alt = JSON.parse(execFileSync('git', ['-C', process.env.HUBSPOT_TEST_GIT || path.join(__dirname, '..', '..', '..'), 'show', '7cf6a62:templates/hubspot/workflow.json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch (e) { console.log('     uebersprungen: git show 7cf6a62 nicht moeglich'); return; }
  // Seit 2.2.0 hat der Server drei Werkzeuge mehr (Segmente, segmente.test.js); ohne sie ist er der von 2.0.0
  const neu = ['search_segments', 'get_record_segments', 'get_segment_members'];
  const ohneNeu = s => JSON.stringify(Object.assign({}, s, { nodes: s.nodes.filter(n => !neu.includes(n.name)),
    connections: Object.fromEntries(Object.entries(s.connections).filter(([k]) => !neu.includes(k))) }));
  assert(ohneNeu(WF.server) === JSON.stringify(alt.server), 'Server-Workflow geaendert');
  const ohneCode = s => JSON.stringify(Object.assign({}, s, { nodes: s.nodes.map(n => n.name === 'HubSpot Logic' ? Object.assign({}, n, { parameters: {} }) : n) }));
  assert(ohneCode(WF.sub) === ohneCode(alt.sub), 'im Sub ausser dem Code etwas geaendert');
  assert(WF.format === alt.format && WF.format_version === alt.format_version, 'Bundle-Kopf');
});

start();
