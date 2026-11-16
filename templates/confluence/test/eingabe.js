'use strict';
// Gemeinsamer Helfer der Confluence-Tests (1.10.0). Er baut die Eingabe des Subs so, wie n8n sie
// im Betrieb liefert: die rohen Argumente des Aufrufs als Feld query, dazu jedes Feld des
// Server-Knotens; ein nicht gesetztes Feld kommt als '' an (der MCP Client fuellt Pflichtfelder
// leer, bei optionalen Feldern liefert $fromAI die Vorgabe ''). Hat das Werkzeug ein eigenes Feld
// query, steht dort dessen Text. Werte kommen als Text an (Zahlen und Listen wandelt der MCP
// Client um). Weitergegeben wird nur, was im Server-Knoten in value UND schema steht (toolWorkflow
// verwirft den Rest); ein Argument, das der Knoten nicht weitergibt, ist ein Fehler im Test. So
// muessen Server und Sub zusammenpassen.
// Kein eigener Test (Name ohne .test.js); node --test laedt nur die Testdateien.
const fs = require('fs');
const path = require('path');

const WF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow.json'), 'utf8'));
const CODE = WF.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const logik = new AsyncFunction('$input', 'helpers', CODE);

function knotenVon(werkzeug) {
  const k = WF.server.nodes.find(n => n.name === werkzeug);
  if (!k) throw new Error('kein Server-Knoten ' + werkzeug);
  return k;
}
// Felder, die n8n an den Sub weitergibt: in value und im schema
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
// Ruft den echten Knotencode mit einer fertigen Eingabe und einer Attrappe fuer httpRequest auf
async function aufruf(eingabeObjekt, helpers) {
  const out = await logik({ first: () => ({ json: eingabeObjekt }) }, helpers);
  return out[0].json;
}
// Kleiner Testlaeufer wie in den uebrigen Dateien: endet mit Exit 1, wenn ein Fall rot ist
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

module.exports = { WF, CODE, logik, eingabe, felderVon, knotenVon, aufruf, laeufer, assert, ersteZeile, STRICHE };
