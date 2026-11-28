'use strict';
// Tests fuer Confluence 1.10.2 (28.11.2026): eingebettete Dateien und Dateilisten des SharePoint Connectors
// (Makros csi-embed-sharepoint-document und csi-embed-sharepoint-list). Der Lesetext nennt Name, Art und Bereich und
// sagt, wie man die Datei ueber SharePoint liest; Videos und Bilder gelten als nicht lesbar. Bis 1.10.1 stand dort nur
// "[Makro csi-embed-sharepoint-document: Inhalt hier nicht enthalten]". Die fuenf Formen der Parameter (Doc.aspx mit
// file=, Adresse mit Pfad, Freigabelink, documentId mit fileType, connectedItems als base64-JSON) wie gemessen am
// 28.11.2026, nur erfundene Werte.
// Aufruf: node templates/confluence/test/sharepoint-einbettung.test.js
const fs = require('fs');
const path = require('path');

const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow.json'), 'utf8'));
const code = wf.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const logic = new AsyncFunction('$input', 'helpers', code);
const SITE = 'example.atlassian.net';
const STRICHE = new RegExp('[' + String.fromCharCode(0x2013) + String.fromCharCode(0x2014) + ']');

function eingabe(werkzeug, roh) {
  const knoten = wf.server.nodes.find(n => n.name === werkzeug);
  const felder = knoten ? Object.keys(knoten.parameters.workflowInputs.value) : [];
  const e = { query: Object.assign({}, roh) };
  for (const f of felder) if (f !== 'action') e[f] = '';
  for (const k of Object.keys(roh)) e[k] = roh[k];
  e.action = werkzeug;
  if (felder.includes('query')) e.query = typeof roh.query === 'string' ? roh.query : '';
  return e;
}
function makeHelpers(seiten) {
  async function httpRequest(req) {
    const url = String(req.url);
    const method = (req.method || 'GET').toUpperCase();
    if (url.includes('/rest/v1/template_credentials')) return [
      { cred_key: 'atlassian_email', cred_value: 'b@example.com' },
      { cred_key: 'atlassian_api_token', cred_value: 't' },
      { cred_key: 'atlassian_site', cred_value: SITE }];
    let m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/pages\/(\d+)(\?body-format=(storage|atlas_doc_format))?$/);
    if (method === 'GET' && m && seiten[m[1]]) {
      const s = seiten[m[1]];
      if (m[3] === 'atlas_doc_format') return { id: m[1], body: { atlas_doc_format: { value: '' } } };
      return { id: m[1], title: 'Musterseite', spaceId: '33001', parentId: '1000000000', authorId: 'abc', createdAt: '2026-11-01T08:00:00.000Z',
        version: { number: 7 }, body: { storage: { value: s.storage || '' } }, _links: { webui: '/spaces/AB/pages/' + m[1] + '/Musterseite' } };
    }
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/pages\/(\d+)\/footer-comments\?body-format=storage&limit=50$/);
    if (method === 'GET' && m && seiten[m[1]]) return { results: [] };
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { httpRequest };
}
async function lese(storage) {
  const out = await logic({ first: () => ({ json: eingabe('get_page', { page_id: P }) }) }, makeHelpers({ [P]: { storage } }));
  const j = out[0].json;
  const r = j.result || '';
  const i = r.indexOf('\nBody:\n');
  return { erste: (j.result || j.error || '').split('\n')[0], body: i >= 0 ? r.slice(i + 7, r.lastIndexOf('\n\n(Ende ')) : null, roh: r };
}

const cases = [];
function test(n, f) { cases.push({ name: n, fn: f }); }
function assert(c, m) { if (!c) throw new Error(m); }
const P = '1000000001';
const DOK = 'csi-embed-sharepoint-document';
function makro(name, params) {
  return '<ac:structured-macro ac:name="' + name + '" ac:schema-version="1" data-layout="default" ac:local-id="aaaa" ac:macro-id="bbbb">'
    + Object.keys(params).map(k => '<ac:parameter ac:name="' + k + '">' + params[k] + '</ac:parameter>').join('') + '</ac:structured-macro>';
}
const b64 = o => Buffer.from(JSON.stringify(o), 'utf8').toString('base64');
const KENNUNG = '01ABCDEFGHIJKLMNOPQRSTUVWXYZ2345';
const VERBUNDEN = b64([{ Id: KENNUNG, DriveId: 'b!AbCdEf_GhIjKl-MnOp', ConnectionDate: '2025-01-01T08:00:00.000Z', ConnectedBy: '00000000-0000-0000-0000-000000000000' }]);
const SUCHE_SEITE = '; der Dateiname steht nicht in Confluence: in SharePoint mit search_files nach Begriffen dieser Seite suchen, dann read_file';
const LESEN_NAME = '; lesen: SharePoint search_files mit dem Dateinamen, dann read_file';
const LIEGT = ': liegt in SharePoint, nicht in Confluence';

const DOC_ASPX = 'https://example.sharepoint.com/:p:/r/sites/TeamAlle/_layouts/15/Doc.aspx?sourcedoc=%7B11111111-2222-3333-4444-555555555555%7D&amp;file=Muster_Vortrag.pptx&amp;action=edit&amp;mobileredirect=true';
const DOC_ASPX_ROH = DOC_ASPX.split('&amp;').join('&');
const STREAM = 'https://example.sharepoint.com/sites/TeamAlle/_layouts/15/stream.aspx?id=%2Fsites%2FTeamAlle%2FFreigegebene%20Dokumente%2FSchulung%2FEinschulung%2D2025%2Emp4&amp;referrer=StreamWebApp';
const FREIGABE = 'https://example.sharepoint.com/:x:/s/TeamAlle/EabcdefGhijk?e=xyz123';
const PFAD = 'https://example.sharepoint.com/sites/TeamAlle/Freigegebene%20Dokumente/Ordner/Bericht%202025.pdf';

const FORMEN = [
  ['Doc.aspx mit file=', makro(DOK, { pasteUrl: DOC_ASPX }),
    '[Eingebettete SharePoint-Datei "Muster_Vortrag.pptx" (PowerPoint, SharePoint-Bereich TeamAlle)' + LIEGT + LESEN_NAME + '. Link fuer die Person: ' + DOC_ASPX_ROH + ']', 'SharePoint-Datei'],
  ['documentId mit fileType pdf', makro(DOK, { displayAs: 'LINK', webUrl: 'https://example.sharepoint.com/sites/TeamAlle', documentId: '66666666-7777-8888-9999-000000000000', fileType: 'pdf' }),
    '[Eingebettete SharePoint-Datei (PDF, SharePoint-Bereich TeamAlle)' + LIEGT + SUCHE_SEITE + ']', 'SharePoint-Datei'],
  ['documentId mit fileType mp4', makro(DOK, { displayAs: 'LINK', webUrl: 'https://example.sharepoint.com/sites/TeamAlle', documentId: '66666666-7777-8888-9999-000000000001', fileType: 'mp4' }),
    '[Eingebettetes SharePoint-Video (SharePoint-Bereich TeamAlle)' + LIEGT + ', auch ueber SharePoint nicht als Text lesbar]', 'SharePoint-Video'],
  ['Freigabelink Excel', makro(DOK, { pasteUrl: FREIGABE }),
    '[Eingebettete SharePoint-Datei (Excel, SharePoint-Bereich TeamAlle)' + LIEGT + SUCHE_SEITE + '. Link fuer die Person: ' + FREIGABE + ']', 'SharePoint-Datei'],
  ['connectedItems mit Video im Pfad', makro(DOK, { displayAs: 'LINK', webUrl: STREAM, connectedItems: VERBUNDEN }),
    '[Eingebettetes SharePoint-Video "Einschulung-2025.mp4" (SharePoint-Bereich TeamAlle)' + LIEGT + ', auch ueber SharePoint nicht als Text lesbar. Link fuer die Person: ' + STREAM.split('&amp;').join('&') + ']', 'SharePoint-Video'],
  ['connectedItems ohne Pfad', makro(DOK, { displayAs: 'LINK', webUrl: 'https://example.sharepoint.com', connectedItems: VERBUNDEN }),
    '[Eingebettete SharePoint-Datei' + LIEGT + '; lesen mit SharePoint read_file, file_id ' + KENNUNG + ']', 'SharePoint-Datei'],
  ['connectedItems kaputt', makro(DOK, { displayAs: 'LINK', webUrl: 'https://example.sharepoint.com', connectedItems: '%%%kein-base64%%%' }),
    '[Eingebettete SharePoint-Datei' + LIEGT + SUCHE_SEITE + ']', 'SharePoint-Datei'],
  ['Adresse mit Pfad und Name', makro(DOK, { pasteUrl: PFAD }),
    '[Eingebettete SharePoint-Datei "Bericht 2025.pdf" (PDF, SharePoint-Bereich TeamAlle)' + LIEGT + LESEN_NAME + '. Link fuer die Person: ' + PFAD + ']', 'SharePoint-Datei'],
  ['Name mit eckigen Klammern', makro(DOK, { pasteUrl: 'https://example.sharepoint.com/:w:/r/sites/TeamAlle/_layouts/15/Doc.aspx?sourcedoc=%7B1%7D&amp;file=Plan%20%5Bentwurf%5D.docx' }),
    '[Eingebettete SharePoint-Datei "Plan entwurf.docx" (Word, SharePoint-Bereich TeamAlle)' + LIEGT + LESEN_NAME + '. Link fuer die Person: https://example.sharepoint.com/:w:/r/sites/TeamAlle/_layouts/15/Doc.aspx?sourcedoc=%7B1%7D&file=Plan%20%5Bentwurf%5D.docx]', 'SharePoint-Datei'],
  ['ohne Parameter, selbstschliessend', '<ac:structured-macro ac:name="' + DOK + '" ac:schema-version="1" />',
    '[Eingebettete SharePoint-Datei' + LIEGT + SUCHE_SEITE + ']', 'SharePoint-Datei'],
  ['Dateiliste', makro('csi-embed-sharepoint-list', { startFolderId: '12345678-0000-0000-0000-000000000000', ListID: '87654321-0000-0000-0000-000000000000', SPSiteUrl: 'https://example.sharepoint.com/sites/TeamAlle', configuredColumnIds: '[&quot;aa&quot;]' }),
    '[Eingebettete SharePoint-Dateiliste (SharePoint-Bereich TeamAlle)' + LIEGT + '; die Dateien darin mit SharePoint search_files oder list_files finden, dann read_file]', 'SharePoint-Dateiliste'],
];

test('1. jede Form ergibt woertlich den erwarteten Platzhalter und zaehlt in der ersten Zeile', async () => {
  for (const [name, storage, erwartet, art] of FORMEN) {
    const r = await lese('<p>Vorher</p>' + storage + '<p>Nachher</p>');
    assert(r.body === 'Vorher\n' + erwartet + '\nNachher', name + ': ' + JSON.stringify(r.body));
    assert(r.erste.endsWith(' Eingebettete Inhalte fehlen hier: 1 (' + art + '); die Platzhalter in eckigen Klammern sagen, wie man sie abruft.'), name + ': ' + r.erste);
    assert(!STRICHE.test(r.roh), name + ': Gedankenstrich');
    assert(!/Makro csi-embed/.test(r.roh), name + ': alter Platzhalter');
  }
});

test('2. zwei verschiedene Einbettungen auf einer Seite: beide Arten in der ersten Zeile', async () => {
  const r = await lese(FORMEN[0][1] + FORMEN[2][1]);
  assert(r.erste.endsWith(' Eingebettete Inhalte fehlen hier: 2 (SharePoint-Datei, SharePoint-Video); die Platzhalter in eckigen Klammern sagen, wie man sie abruft.'), r.erste);
});

test('3. Einbettung in einem Aufklapp-Bereich und in einer Tabellenzelle', async () => {
  const r1 = await lese('<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">Unterlagen</ac:parameter><ac:rich-text-body>' + FORMEN[1][1] + '</ac:rich-text-body></ac:structured-macro>');
  assert(r1.body === '[+] Unterlagen\n' + FORMEN[1][2], JSON.stringify(r1.body));
  const r2 = await lese('<table><tbody><tr><td><p>Datei</p></td><td>' + FORMEN[0][1] + '</td></tr></tbody></table>');
  assert(r2.body === '| Datei | ' + FORMEN[0][2] + ' |', JSON.stringify(r2.body));
});

test('4. Storage-Ansicht bleibt unveraendert (Makro im Wortlaut)', async () => {
  const out = await logic({ first: () => ({ json: eingabe('get_page', { page_id: P, format: 'storage' }) }) }, makeHelpers({ [P]: { storage: FORMEN[0][1] } }));
  const r = out[0].json.result || '';
  if (/Body \(storage/.test(r)) assert(r.includes('ac:name="' + DOK + '"'), 'Makro fehlt in der Storage-Ansicht');
});

test('5. andere Makros unveraendert (view-file, widget, unbekannt)', async () => {
  const r = await lese('<ac:structured-macro ac:name="view-file"><ac:parameter ac:name="name"><ri:attachment ri:filename="Leitfaden.pdf" /></ac:parameter></ac:structured-macro>'
    + '<ac:structured-macro ac:name="csi-embed-anderes" ac:schema-version="1" />');
  assert(r.body === '[Eingebettete Datei Leitfaden.pdf: hier nicht lesbar]\n[Makro csi-embed-anderes: Inhalt hier nicht enthalten]', JSON.stringify(r.body));
});

(async () => {
  let ok = 0;
  for (const c of cases) {
    try { await c.fn(); ok++; console.log('ok   ' + c.name); } catch (e) { console.log('FAIL ' + c.name + '\n     ' + e.message); }
  }
  console.log(ok + ' von ' + cases.length + ' Faellen bestanden');
  process.exit(ok === cases.length ? 0 : 1);
})();
