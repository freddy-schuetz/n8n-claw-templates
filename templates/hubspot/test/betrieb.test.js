'use strict';
// Tests fuer HubSpot 2.0.0 (28.11.2026), Betrieb: 429 wartet das Zeitfenster aus X-HubSpot-RateLimit-Interval-Milliseconds ab
// (die Suche schickt keine solchen Koepfe: 1 s), 477 die Sekunden aus Retry-After, 423 mindestens 2 s; hoechstens ein zweiter
// Versuch; 502, 503, 504 und Netzfehler nur bei lesenden Anfragen; keine Wartezeit ueber das Zeitbudget des Aufrufs hinaus.
// Wartezeiten werden nur notiert (setTimeout ersetzt). Nur erfundene Werte.
// Aufruf: node templates/hubspot/test/betrieb.test.js
const { aufruf, antwort, attrappe, eingabe, CODE, laeufer, assert } = require('./attrappe');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const zu = muster => x => muster.test(x.url);
const drossel = (ms, extra) => antwort(429, Object.assign({ status: 'error', message: 'You have reached your ten_secondly_rolling limit.', errorType: 'RATE_LIMIT', policyName: 'TEN_SECONDLY_ROLLING' }, extra || {}),
  ms === undefined ? {} : { 'X-HubSpot-RateLimit-Interval-Milliseconds': String(ms), 'x-hubspot-ratelimit-max': '190', 'x-hubspot-ratelimit-remaining': '0' });
const owners = r => r.hubspot.filter(x => /\/crm\/v3\/owners/.test(x.url));

const { test, start } = laeufer();

test('1. 429 mit Zeitfenster 10000 ms: wartet 10 s, zweiter Versuch gelingt', async () => {
  const r = await aufruf('list_owners', {}, { stoerungen: [{ wenn: zu(/owners/), antwort: drossel(10000) }] });
  assert(r.ok && owners(r).length === 2 && JSON.stringify(r.warten) === '[10000]', JSON.stringify(r.warten) + ' ' + r.text);
});

test('2. 429 zweimal: kein dritter Versuch, ehrliche Meldung mit der Pause', async () => {
  const r = await aufruf('list_owners', {}, { stoerungen: [{ wenn: zu(/owners/), antwort: drossel(10000), mal: 5 }] });
  assert(!r.ok && owners(r).length === 2, 'Versuche: ' + owners(r).length);
  assert(r.text === 'HubSpot list_owners: HubSpot drosselt (HTTP 429, auch nach einer Pause von 10 s). In einer Minute erneut versuchen.', r.text);
});

test('3. 429 der Suche ohne Koepfe: 1 s Pause, dann gelingt sie', async () => {
  const r = await aufruf('search_contacts', { query: 'Musterfrau' }, { stoerungen: [{ wenn: zu(/search/), antwort: drossel() }] });
  assert(r.ok && r.hubspot.filter(zu(/search/)).length === 2 && r.warten[0] === 1000 && r.warten.slice(1).every(w => w <= 200), JSON.stringify(r.warten));
});

test('4. 429 DAILY: kein zweiter Versuch, Meldung zum Tageskontingent', async () => {
  const r = await aufruf('list_owners', {}, { stoerungen: [{ wenn: zu(/owners/), antwort: drossel(10000, { policyName: 'DAILY', message: 'You have reached your daily limit.' }) }] });
  assert(!r.ok && owners(r).length === 1 && !r.warten.length && /Tageskontingent der HubSpot-API ist erschoepft \(HTTP 429, DAILY\)/.test(r.text), r.text);
});

test('5. Zeitfenster laenger als 15 s: hoechstens 15 s Pause; Kopfname in beliebiger Schreibweise', async () => {
  const r = await aufruf('list_owners', {}, { stoerungen: [{ wenn: zu(/owners/), antwort: antwort(429, { message: 'x' }, { 'x-HUBSPOT-ratelimit-INTERVAL-milliseconds': '60000' }) }] });
  assert(r.ok && JSON.stringify(r.warten) === '[15000]', JSON.stringify(r.warten));
});

test('6. 477 mit Retry-After 5: wartet 5 s und versucht es noch einmal', async () => {
  const r = await aufruf('get_company', { company_id: '601' }, { stoerungen: [{ wenn: zu(/companies\/601/), antwort: antwort(477, { message: 'Migration in progress' }, { 'Retry-After': '5' }) }] });
  assert(r.ok && JSON.stringify(r.warten) === '[5000]' && r.text.startsWith('Unternehmen 601: Beispiel GmbH'), JSON.stringify(r.warten) + ' ' + r.text);
});

test('7. 477 mit Retry-After 3600: kein Warten, Meldung nennt die Zeit', async () => {
  const r = await aufruf('get_company', { company_id: '601' }, { stoerungen: [{ wenn: zu(/companies\/601/), antwort: antwort(477, { message: 'Migration in progress' }, { 'retry-after': '3600' }) }] });
  assert(!r.ok && !r.warten.length && r.hubspot.length === 1, JSON.stringify(r.warten));
  assert(r.text === 'HubSpot get_company: HubSpot zieht das Konto gerade um (HTTP 477, Migration); laut HubSpot erst nach 60 min wieder. Spaeter erneut versuchen.', r.text);
});

test('8. 423: mindestens 2 s Pause (auch wenn Retry-After 1 s sagt), dann der zweite Versuch', async () => {
  let r = await aufruf('update_deal', { deal_id: '701', amount: '13000' }, { stoerungen: [{ wenn: x => x.method === 'PATCH', antwort: antwort(423, { message: 'locked' }) }] });
  assert(r.ok && r.warten.length === 1 && r.warten[0] >= 2000 && r.hubspot.filter(x => x.method === 'PATCH').length === 2, JSON.stringify(r.warten) + ' ' + r.text);
  r = await aufruf('update_deal', { deal_id: '701', amount: '13000' }, { stoerungen: [{ wenn: x => x.method === 'PATCH', antwort: antwort(423, { message: 'locked' }, { 'Retry-After': '1' }) }] });
  assert(r.ok && r.warten[0] >= 2000, JSON.stringify(r.warten));
  r = await aufruf('update_deal', { deal_id: '701', amount: '13000' }, { stoerungen: [{ wenn: x => x.method === 'PATCH', antwort: antwort(423, { message: 'locked' }), mal: 2 }] });
  assert(!r.ok && /kurz gesperrt \(HTTP 423, auch nach einer Pause von 3 s\)/.test(r.text) && /Nichts wurde ausgefuehrt\.$/.test(r.text), r.text);
});

test('9. 502 beim Lesen: ein zweiter Versuch nach 2 s; beim Schreiben keiner (sonst doppelt angelegt)', async () => {
  let r = await aufruf('get_deal', { deal_id: '701' }, { stoerungen: [{ wenn: x => x.method === 'GET' && /deals\/701/.test(x.url), antwort: antwort(502, { message: 'Bad Gateway' }) }] });
  assert(r.ok && r.warten[0] === 2000, JSON.stringify(r.warten));
  r = await aufruf('create_contact', { email: 'neu@example.com' }, { stoerungen: [{ wenn: x => x.method === 'POST' && /objects\/contacts$/.test(x.url), antwort: antwort(502, { message: 'Bad Gateway' }) }] });
  assert(!r.ok && !r.warten.length && r.hubspot.length === 1 && /HubSpot-Fehler \(HTTP 502\): Bad Gateway/.test(r.text), r.text);
  r = await aufruf('get_deal', { deal_id: '701' }, { stoerungen: [{ wenn: x => /deals\/701/.test(x.url), antwort: antwort(500, { message: 'Internal error', correlationId: 'k-500' }) }] });
  assert(!r.ok && !r.warten.length && r.text === 'HubSpot get_deal: HubSpot-Fehler (HTTP 500): Internal error (HubSpot-Kennung k-500). Spaeter erneut versuchen.', r.text);
});

test('10. Netzfehler: lesend ein zweiter Versuch, schreibend keiner; ehrliche Meldung', async () => {
  let r = await aufruf('list_owners', {}, { stoerungen: [{ wenn: zu(/owners/), wirft: 'getaddrinfo EAI_AGAIN api.hubapi.com' }] });
  assert(r.ok && r.warten[0] === 2000, JSON.stringify(r.warten));
  r = await aufruf('create_note', { body: 'Notiz' }, { stoerungen: [{ wenn: zu(/notes/), wirft: 'socket hang up' }] });
  assert(!r.ok && !r.warten.length && r.text === 'HubSpot create_note: HubSpot nicht erreichbar (socket hang up). Nichts wurde ausgefuehrt.', r.text);
});

test('11. zweiter Versuch scheitert anders: die zweite Antwort zaehlt, mit der Pause im Text', async () => {
  const r = await aufruf('list_owners', {}, { stoerungen: [{ wenn: zu(/owners/), antwort: drossel(10000) }, { wenn: zu(/owners/), antwort: antwort(503, { message: 'Service Unavailable' }) }] });
  assert(!r.ok && owners(r).length === 2 && r.text === 'HubSpot list_owners: HubSpot-Fehler (HTTP 503, auch nach einer Pause von 10 s): Service Unavailable. Spaeter erneut versuchen.', r.text);
});

test('12. Zeitbudget: ist der Aufruf schon fast 120 s alt, wartet er nicht mehr, sondern meldet', async () => {
  const a = attrappe({ stoerungen: [{ wenn: zu(/owners/), antwort: drossel(10000) }] });
  const echtNow = Date.now, echtTimeout = global.setTimeout;
  const basis = echtNow();
  let n = 0;
  const warten = [];
  Date.now = () => basis + (n++ === 0 ? 0 : 115000);
  global.setTimeout = (fn, ms) => { warten.push(ms); return echtTimeout(fn, 0); };
  let out;
  try { out = await new AsyncFunction('$input', 'helpers', CODE)({ first: () => ({ json: eingabe('list_owners', {}) }) }, a.helpers); }
  finally { Date.now = echtNow; global.setTimeout = echtTimeout; }
  assert(out[0].json.error && /HTTP 429\)/.test(out[0].json.error) && !warten.length, JSON.stringify(out[0].json) + ' ' + JSON.stringify(warten));
});

test('13. Hilfsabrufe (Zustaendige, Stufen) nutzen dieselbe Wiederholung: 429 beim Laden der Namen, danach Namen da', async () => {
  const r = await aufruf('list_deals', {}, { stoerungen: [{ wenn: x => /owners/.test(x.url) && !/archived/.test(x.url), antwort: drossel(5000) }] });
  assert(r.ok && r.text.includes('Zustaendig: Max Mustermann') && r.warten.includes(5000), r.text + ' ' + JSON.stringify(r.warten));
});

start();
