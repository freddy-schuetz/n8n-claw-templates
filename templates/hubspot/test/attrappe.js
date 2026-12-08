'use strict';
// Gemeinsamer Helfer der HubSpot-Tests (2.0.0, 28.11.2026). Kein eigener Test (Name ohne .test.js).
//
// eingabe(werkzeug, roh): die Eingabe des Subs so, wie n8n sie im Betrieb liefert (Muster Confluence 1.10): die rohen
// Argumente als Feld query, dazu jedes Feld des Server-Knotens; ein nicht gesetztes Feld kommt als '' an (der MCP Client
// fuellt jedes Feld). Hat das Werkzeug ein eigenes Feld query, steht dort dessen Text. Weitergegeben wird nur, was im
// Server-Knoten in value UND schema steht (toolWorkflow verwirft den Rest); ein Argument, das der Knoten nicht weitergibt,
// ist ein Fehler im Test.
//
// Attrappe: spielt PostgREST (template_credentials) und die HubSpot-API (Objekte, Suche, Batch, Zustaendige, Pipelines,
// Verknuepfungen v4) mit einem kleinen Datenbestand aus erfundenen Namen. Jede Anfrage steht im Protokoll. Stoerungen
// (429, 477, 423, 403, 401, 5xx, Netzfehler) kommen aus einer Liste, die der Test vorgibt. setTimeout ist waehrend eines
// Aufrufs ersetzt: Wartezeiten werden nur notiert, der Test wartet nicht. Seit 2.1.0 steht die Zeitgrenze der Anfrage
// (timeout) mit im Protokoll; Notizen fuer notes/batch/read setzt ein Test ueber opt.daten.
const fs = require('fs');
const path = require('path');

const WF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow.json'), 'utf8'));
const CODE = WF.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const logik = new AsyncFunction('$input', 'helpers', CODE);
const API = 'https://api.hubapi.com';
const SCHLUESSEL = 'pat-eu1-attrappe-0000-1111-2222-333333333333';

function knotenVon(werkzeug) {
  const k = WF.server.nodes.find(n => n.name === werkzeug);
  if (!k) throw new Error('kein Server-Knoten ' + werkzeug);
  return k;
}
function felderVon(werkzeug) {
  const wi = knotenVon(werkzeug).parameters.workflowInputs;
  const imSchema = wi.schema.map(s => s.id);
  return Object.keys(wi.value).filter(k => imSchema.includes(k));
}
function alsText(v) {
  if (typeof v === 'string') return v;
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
function eingabe(werkzeug, roh) {
  roh = roh || {};
  const felder = felderVon(werkzeug);
  const args = {};
  for (const k of Object.keys(roh)) {
    if (k === 'action' || !felder.includes(k)) throw new Error('Feld ' + k + ' gibt der Server-Knoten ' + werkzeug + ' nicht an den Sub weiter');
    args[k] = alsText(roh[k]);
  }
  const e = { query: Object.assign({}, args) };
  for (const f of felder) if (f !== 'action') e[f] = args[f] !== undefined ? args[f] : '';
  e.action = knotenVon(werkzeug).parameters.workflowInputs.value.action;
  if (felder.includes('query')) e.query = args.query !== undefined ? args.query : '';
  return e;
}

// ---- Datenbestand (erfunden) ----
function bestand() {
  return {
    contacts: {
      '501': { firstname: 'Anna', lastname: 'Musterfrau', email: 'anna@example.com', company: 'Beispiel GmbH', jobtitle: 'Marketingleitung',
        phone: '+43 662 000000', mobilephone: '+43 660 0000000', hubspot_owner_id: '71', lifecyclestage: 'customer', hs_lead_status: 'OPEN',
        createdate: '2026-02-01T09:00:00.000Z', lastmodifieddate: '2026-11-20T14:30:00.000Z', city: 'Salzburg' },
      '502': { firstname: 'Bernd', lastname: 'Beispiel', email: 'bernd@example.org', company: 'Muster AG', jobtitle: 'Einkauf',
        phone: '+43 1 0000000', hubspot_owner_id: '72', createdate: '2026-03-01T09:00:00.000Z', lastmodifieddate: '2026-11-21T08:00:00.000Z' },
    },
    companies: {
      '601': { name: 'Beispiel GmbH', domain: 'beispiel.example', city: 'Salzburg', country: 'Austria', industry: 'LEISURE_TRAVEL_TOURISM',
        hubspot_owner_id: '71', phone: '+43 662 111111', description: 'Erfundenes Unternehmen fuer Tests', createdate: '2026-01-10T10:00:00.000Z',
        hs_lastmodifieddate: '2026-11-10T10:00:00.000Z' },
    },
    deals: {
      '701': { dealname: 'Sommerkampagne 2027', amount: '12500', deal_currency_code: 'EUR', dealstage: 'presentationscheduled', pipeline: 'default',
        closedate: '2026-12-31T23:30:00.000Z', hubspot_owner_id: '71', dealtype: 'newbusiness', description: 'Erfundener Deal',
        createdate: '2026-10-01T08:00:00.000Z', hs_lastmodifieddate: '2026-11-25T16:45:00.000Z' },
      '702': { dealname: 'Winterangebot', amount: '800', dealstage: '9001', pipeline: '8001', closedate: '2027-02-15T11:00:00.000Z',
        hubspot_owner_id: '79', createdate: '2026-09-01T08:00:00.000Z', hs_lastmodifieddate: '2026-11-01T08:00:00.000Z' },
    },
    tickets: {
      '801': { subject: 'Rueckfrage zur Rechnung', hs_pipeline: '0', hs_pipeline_stage: '1', hs_ticket_priority: 'HIGH', hubspot_owner_id: '72',
        createdate: '2026-11-02T07:00:00.000Z', hs_lastmodifieddate: '2026-11-03T07:00:00.000Z', content: 'Erfundener Inhalt' },
    },
    notes: {}, tasks: {},
    owners: [
      { id: '71', firstName: 'Max', lastName: 'Mustermann', email: 'max@example.com', archived: false, teams: [{ id: '1', name: 'Vertrieb' }] },
      { id: '72', firstName: 'Erika', lastName: 'Musterfrau', email: 'erika@example.com', archived: false, teams: [] },
    ],
    archivierteOwners: [{ id: '79', firstName: 'Otto', lastName: 'Normal', email: 'otto@example.com', archived: true }],
    pipelines: {
      deals: [
        { id: 'default', label: 'Vertriebspipeline', displayOrder: 0, archived: false, stages: [
          { id: 'appointmentscheduled', label: 'Termin vereinbart', displayOrder: 0, archived: false, metadata: { probability: '0.2' } },
          { id: 'presentationscheduled', label: 'Praesentation geplant', displayOrder: 1, archived: false, metadata: { probability: '0.6' } },
          { id: 'closedwon', label: 'Gewonnen', displayOrder: 2, archived: false, metadata: { probability: '1.0' } },
          { id: 'altstufe', label: 'Alte Stufe', displayOrder: 3, archived: true, metadata: { probability: '0.1' } }] },
        { id: '8001', label: 'Partnerpipeline', displayOrder: 1, archived: false, stages: [
          { id: '9001', label: 'Erstgespraech', displayOrder: 0, archived: false, metadata: { probability: '0.1' } }] },
      ],
      tickets: [
        { id: '0', label: 'Support', displayOrder: 0, archived: false, stages: [
          { id: '1', label: 'Neu', displayOrder: 0, archived: false, metadata: { ticketState: 'OPEN' } },
          { id: '4', label: 'Geschlossen', displayOrder: 1, archived: false, metadata: { ticketState: 'CLOSED' } }] },
      ],
    },
    verknuepfungen: { 'companies/601/contacts': [{ toObjectId: 501, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId: 280, label: null }, { category: 'USER_DEFINED', typeId: 9, label: 'Hauptkontakt' }] },
      { toObjectId: 502, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId: 280, label: null }] }],
    'deals/701/contacts': [{ toObjectId: 501, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId: 3, label: null }] }],
    'deals/701/companies': [{ toObjectId: 601, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId: 5, label: null }] }] },
    // Segmente (2.2.0): Listen wie in v3 (listId als Text, hs_list_size in additionalProperties), Mitgliedschaften je
    // Datensatz (objectTypeId/Kennung) und Mitglieder je Segment. Seitengroessen setzt ein Test ueber opt.daten.
    segmente: [
      { listId: '11', name: 'Newsletter Deutsch', objectTypeId: '0-1', processingType: 'DYNAMIC', processingStatus: 'COMPLETE', listVersion: 3,
        createdAt: '2025-01-01T10:00:00.000Z', updatedAt: '2026-12-05T13:03:00.000Z', additionalProperties: { hs_list_size: '4512', hs_list_reference_count: '2' } },
      { listId: '12', name: 'G' + String.fromCharCode(0xe4) + 'ste Sommer 2026', objectTypeId: '0-1', processingType: 'MANUAL', processingStatus: 'COMPLETE',
        listVersion: 1, updatedAt: '2026-11-01T08:00:00.000Z', additionalProperties: { hs_list_size: '120' } },
      { listId: '13', name: 'Newsletter Englisch', objectTypeId: '0-1', processingType: 'DYNAMIC', processingStatus: 'COMPLETE', listVersion: 2,
        updatedAt: '2026-10-01T08:00:00.000Z', additionalProperties: { hs_list_size: '980' } },
      { listId: '14', name: 'Partnerbetriebe', objectTypeId: '0-2', processingType: 'MANUAL', processingStatus: 'COMPLETE', listVersion: 1,
        updatedAt: '2026-09-01T08:00:00.000Z', additionalProperties: { hs_list_size: '2' } },
      { listId: '15', name: 'Messe 2025', objectTypeId: '0-1', processingType: 'SNAPSHOT', processingStatus: 'COMPLETE', listVersion: 1,
        updatedAt: '2025-03-01T08:00:00.000Z', additionalProperties: { hs_list_size: '33' } },
      { listId: '16', name: 'Newsletter Firmen', objectTypeId: '0-2', processingType: 'DYNAMIC', processingStatus: 'PROCESSING', listVersion: 1,
        updatedAt: '2026-12-01T08:00:00.000Z', additionalProperties: { hs_list_size: '5' } },
    ],
    mitgliedschaften: {
      '0-1/501': [{ listId: '11', firstAddedTimestamp: '2026-01-10T09:00:00.000Z', lastAddedTimestamp: '2026-02-01T09:00:00.000Z', listVersion: 3 },
        { listId: '12', firstAddedTimestamp: '2026-06-15T22:30:00.000Z', lastAddedTimestamp: '2026-06-15T22:30:00.000Z', listVersion: 1 }],
      '0-2/601': [{ listId: '14', firstAddedTimestamp: '2026-03-03T10:00:00.000Z', lastAddedTimestamp: '2026-03-03T10:00:00.000Z', listVersion: 1 }],
    },
    mitgliedschaftSeite: 1000,
    segmentMitglieder: { '11': ['501', '502'], '12': ['501'], '13': ['502'], '14': ['601'], '15': [], '16': ['601'] },
  };
}

function antwort(statusCode, body, headers) { return { statusCode, headers: headers || {}, body }; }

// opt: creds (Zeilen fuer template_credentials, Vorgabe: der Schluessel), credsWirft, stoerungen ([{ wenn: (req) => bool, antwort|wirft,
// mal }]), suche (Funktion (typ, body, daten) -> { results, total, paging }), daten (Bestand aendern)
function attrappe(opt) {
  opt = opt || {};
  const daten = bestand();
  if (opt.daten) opt.daten(daten);
  const log = [];
  const stoerungen = (opt.stoerungen || []).map(s => Object.assign({ mal: 1 }, s));
  let neueId = 900;
  function obj(typ, id) { return daten[typ] && daten[typ][String(id)]; }
  function props(typ, id, liste) {
    const o = obj(typ, id) || {};
    const p = {};
    for (const k of liste) if (o[k] !== undefined) p[k] = o[k];
    p.hs_object_id = String(id);
    return p;
  }
  async function httpRequest(req) {
    const url = String(req.url);
    const method = String(req.method || 'GET').toUpperCase();
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { /* roh */ } }
    const eintrag = { method, url, body, headers: req.headers || {}, full: !!req.returnFullResponse, timeout: req.timeout };
    log.push(eintrag);
    if (url.includes('/rest/v1/template_credentials')) {
      if (opt.credsWirft) throw new Error('connect ECONNREFUSED 172.18.0.5:8000');
      return opt.creds !== undefined ? opt.creds : [{ cred_key: 'hubspot_pat', cred_value: SCHLUESSEL }];
    }
    if (!url.startsWith(API + '/')) throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
    if (!req.returnFullResponse || !req.ignoreHttpStatusErrors) throw new Error('HubSpot-Aufruf ohne returnFullResponse und ignoreHttpStatusErrors');
    for (const s of stoerungen) {
      if (s.mal > 0 && s.wenn(eintrag)) {
        s.mal--;
        if (s.wirft) throw new Error(s.wirft);
        return s.antwort;
      }
    }
    const u = new URL(url);
    const p = u.pathname;
    const q = u.searchParams;
    let m;
    if (method === 'GET' && p === '/crm/v3/owners') {
      const quelle = q.get('archived') === 'true' ? daten.archivierteOwners : daten.owners;
      let liste = quelle.slice();
      if (q.get('email')) liste = liste.filter(o => o.email === q.get('email'));
      const ab = Number(q.get('after') || 0), lim = Number(q.get('limit') || 100);
      const seite = liste.slice(ab, ab + lim);
      const r = { results: seite };
      if (ab + lim < liste.length) r.paging = { next: { after: String(ab + lim) } };
      return antwort(200, r);
    }
    if (method === 'GET' && (m = /^\/crm\/v3\/pipelines\/(deals|tickets)$/.exec(p))) return antwort(200, { results: daten.pipelines[m[1]] });
    if (method === 'POST' && (m = /^\/crm\/v3\/objects\/([a-z]+)\/search$/.exec(p))) {
      const typ = m[1];
      if (opt.suche) return antwort(200, opt.suche(typ, body, daten));
      const ids = Object.keys(daten[typ] || {});
      const ab = Number(body.after || 0);
      const seite = ids.slice(ab, ab + body.limit);
      const r = { total: ids.length, results: seite.map(id => ({ id, properties: props(typ, id, body.properties || []) })) };
      if (ab + body.limit < ids.length) r.paging = { next: { after: String(ab + body.limit) } };
      return antwort(200, r);
    }
    if (method === 'POST' && (m = /^\/crm\/v3\/objects\/([a-z]+)\/batch\/read$/.exec(p))) {
      const typ = m[1];
      return antwort(200, { status: 'COMPLETE', results: body.inputs.filter(i => obj(typ, i.id)).map(i => ({ id: String(i.id), properties: props(typ, i.id, body.properties || []) })) });
    }
    if ((m = /^\/crm\/v3\/objects\/([a-z]+)\/([^/]+)$/.exec(p))) {
      const typ = m[1];
      let id = decodeURIComponent(m[2]);
      if (method === 'GET') {
        if (q.get('idProperty') === 'email') {
          const f = Object.keys(daten[typ]).find(k => daten[typ][k].email === id);
          if (!f) return antwort(404, { status: 'error', message: 'Object not found.', category: 'OBJECT_NOT_FOUND' });
          id = f;
        }
        if (!obj(typ, id)) return antwort(404, { status: 'error', message: 'Object not found.  objectId are usually numeric.', category: 'OBJECT_NOT_FOUND', correlationId: 'aaaa-bbbb' });
        const r = { id: String(id), properties: props(typ, id, (q.get('properties') || '').split(',').filter(Boolean)) };
        if (q.get('associations')) {
          r.associations = {};
          for (const zu of q.get('associations').split(',')) {
            const l = daten.verknuepfungen[typ + '/' + id + '/' + zu] || [];
            if (l.length) r.associations[zu] = { results: l.map(a => ({ id: String(a.toObjectId), type: typ.slice(0, -1) + '_to_' + zu.slice(0, -1) })) };
          }
        }
        return antwort(200, r);
      }
      if (method === 'PATCH') {
        if (!obj(typ, id)) return antwort(404, { status: 'error', message: 'Object not found.' });
        Object.assign(daten[typ][id], body.properties);
        return antwort(200, { id: String(id), properties: body.properties });
      }
      if (method === 'DELETE') {
        if (!obj(typ, id)) return antwort(404, { status: 'error', message: 'Object not found.' });
        delete daten[typ][id];
        return antwort(204, '');
      }
    }
    if (method === 'POST' && (m = /^\/crm\/v3\/objects\/([a-z]+)$/.exec(p))) {
      const id = String(++neueId);
      daten[m[1]][id] = Object.assign({}, body.properties);
      return antwort(201, { id, properties: body.properties });
    }
    if ((m = /^\/crm\/v4\/objects\/([a-z]+)\/(\d+)\/associations\/([a-z]+)$/.exec(p)) && method === 'GET') {
      const l = daten.verknuepfungen[m[1] + '/' + m[2] + '/' + m[3]] || [];
      const ab = Number(q.get('after') || 0), lim = Number(q.get('limit') || 500);
      const r = { results: l.slice(ab, ab + lim) };
      if (ab + lim < l.length) r.paging = { next: { after: String(ab + lim) } };
      return antwort(200, r);
    }
    if (method === 'PUT' && /^\/crm\/v4\/objects\/[a-z]+\/\d+\/associations\/default\/[a-z]+\/\d+$/.test(p)) return antwort(200, { status: 'COMPLETE', results: [] });
    // Segmente (Lists API v3)
    const segment = id => daten.segmente.find(l => String(l.listId) === String(id));
    const keinSegment = id => antwort(404, { status: 'error', message: 'List does not exist with listId ' + id + '.', category: 'OBJECT_NOT_FOUND' });
    if (method === 'POST' && p === '/crm/v3/lists/search') {
      const ab = Number(body.offset || 0), n = Number(body.count || 20);
      const seite = daten.segmente.slice(ab, ab + n).map(l => JSON.parse(JSON.stringify(l)));
      return antwort(200, { offset: ab + seite.length, hasMore: ab + seite.length < daten.segmente.length, total: daten.segmente.length, lists: seite });
    }
    if (method === 'GET' && p === '/crm/v3/lists') {
      const ids = q.getAll('listIds');
      return antwort(200, { lists: daten.segmente.filter(l => ids.includes(String(l.listId))) });
    }
    if (method === 'GET' && (m = /^\/crm\/v3\/lists\/records\/(0-[0-9]+)\/(\d+)\/memberships$/.exec(p))) {
      const l = daten.mitgliedschaften[m[1] + '/' + m[2]] || [];
      const ab = Number(q.get('after') || 0), n = daten.mitgliedschaftSeite;
      const r = { results: l.slice(ab, ab + n), total: l.length };
      if (ab + n < l.length) r.paging = { next: { after: String(ab + n) } };
      return antwort(200, r);
    }
    if (method === 'GET' && (m = /^\/crm\/v3\/lists\/(\d+)\/memberships$/.exec(p))) {
      if (!segment(m[1])) return keinSegment(m[1]);
      const ids = daten.segmentMitglieder[m[1]] || [];
      const ab = q.get('after') ? Number(String(q.get('after')).replace(/^cur/, '')) : 0, n = Number(q.get('limit') || 100);
      const r = { results: ids.slice(ab, ab + n).map((id, i) => ({ recordId: id, membershipTimestamp: '2026-0' + (i % 9 + 1) + '-15T10:00:00.000Z' })), total: ids.length };
      if (ab + n < ids.length) r.paging = { next: { after: 'cur' + (ab + n) } };
      return antwort(200, r);
    }
    if (method === 'GET' && (m = /^\/crm\/v3\/lists\/(\d+)$/.exec(p))) {
      const l = segment(m[1]);
      return l ? antwort(200, { list: JSON.parse(JSON.stringify(l)) }) : keinSegment(m[1]);
    }
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, log, daten };
}

// Ruft den echten Knotencode auf; setTimeout ist ersetzt (Wartezeiten nur notiert).
async function aufruf(werkzeug, roh, opt) {
  const a = attrappe(opt);
  const warten = [];
  const echt = global.setTimeout;
  global.setTimeout = (fn, ms) => { warten.push(ms); return echt(fn, 0); };
  let out;
  try { out = await logik({ first: () => ({ json: eingabe(werkzeug, roh) }) }, a.helpers); }
  finally { global.setTimeout = echt; }
  const json = out[0].json;
  const hubspot = a.log.filter(x => x.url.startsWith(API));
  return { json, text: json.result !== undefined ? json.result : json.error, ok: json.result !== undefined, log: a.log, hubspot, warten, daten: a.daten };
}
// Rohaufruf mit fertiger Eingabe (fuer Faelle, die eingabe() bewusst nicht baut)
async function rohAufruf(e, opt) {
  const a = attrappe(opt);
  const out = await logik({ first: () => ({ json: e }) }, a.helpers);
  return { json: out[0].json, log: a.log };
}

function laeufer() {
  const faelle = [];
  return {
    test: (name, fn) => faelle.push({ name, fn }),
    start: async () => {
      let ok = 0, rot = 0;
      for (const f of faelle) {
        try { await f.fn(); ok++; console.log('ok   ' + f.name); }
        catch (e) { rot++; console.log('FAIL ' + f.name + '\n     ' + (e && e.message)); }
      }
      console.log('\n' + ok + ' von ' + (ok + rot) + ' Faellen bestanden');
      process.exit(rot ? 1 : 0);
    },
  };
}
function assert(c, m) { if (!c) throw new Error(m); }
const ersteZeile = t => String(t === undefined || t === null ? '' : t).split('\n')[0];
const STRICHE = new RegExp('[' + String.fromCharCode(0x2013) + String.fromCharCode(0x2014) + ']');
const OPERATOREN = ['EQ', 'NEQ', 'LT', 'LTE', 'GT', 'GTE', 'BETWEEN', 'IN', 'NOT_IN', 'HAS_PROPERTY', 'NOT_HAS_PROPERTY', 'CONTAINS_TOKEN', 'NOT_CONTAINS_TOKEN'];
const alleOperatoren = t => OPERATOREN.every(o => new RegExp('(^|[^A-Z_])' + o + '([^A-Z_]|$)').test(String(t)));
const SCHREIBEND = ['create_contact', 'update_contact', 'delete_contact', 'create_company', 'update_company', 'delete_company', 'create_deal',
  'update_deal', 'delete_deal', 'create_ticket', 'update_ticket', 'delete_ticket', 'create_note', 'create_task', 'associate_objects'];

module.exports = { WF, CODE, API, SCHLUESSEL, eingabe, felderVon, knotenVon, attrappe, antwort, aufruf, rohAufruf, laeufer, assert, ersteZeile,
  STRICHE, OPERATOREN, alleOperatoren, SCHREIBEND };
