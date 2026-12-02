'use strict';
// Tests fuer Vexa Meetings 2.5.3: Teams-Webinare und Town Halls (Links auf
// events.teams.microsoft.com). Vexa kann dort nicht teilnehmen (Vexa-Issue #501,
// die Meetings-API nimmt nur die Web-Hosts von Teams und antwortet sonst 422).
// deploy_meeting_bot und check_meeting_url sagen das ehrlich, ohne Vexa zu fragen;
// fuer jeden anderen Link bleibt alles, wie es war. Echter Knotencode, gefaelschte
// HTTP-Aufrufe, alle Kennungen erfunden.
// Aufruf: node templates/vexa-meetings/test/vexa-webinar.test.js
// Gegen einen anderen Stand: VEXA_WORKFLOW=<pfad zu workflow.json> node ...
const fs = require('fs');
const path = require('path');
const wf = JSON.parse(fs.readFileSync(process.env.VEXA_WORKFLOW || path.join(__dirname, '..', 'workflow.json'), 'utf8'));
const code = wf.sub.nodes.find(n => n.type === 'n8n-nodes-base.code').parameters.jsCode;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const logic = new AsyncFunction('$input', 'helpers', code);
const API = 'https://api.cloud.vexa.ai';

function makeHelpers() {
  const log = [];
  async function httpRequest(req) {
    const url = String(req.url);
    const method = (req.method || 'GET').toUpperCase();
    log.push({ method: method, url: url });
    if (url.includes('/rest/v1/template_credentials')) {
      return [
        { cred_key: 'vexa_api_key', cred_value: 'vxa_bot_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
        { cred_key: 'vexa_tx_key', cred_value: 'vxa_tx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
        { cred_key: 'vexa_timezone', cred_value: 'Europe/Vienna' }
      ];
    }
    if (url === API + '/meetings') return { meetings: [] };
    if (method === 'POST' && url === API + '/bots') return { id: 28999, status: 'requested' };
    throw new Error('unmocked request: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, log };
}
async function run(input) {
  const m = makeHelpers();
  const out = await logic({ first: () => ({ json: input }) }, m.helpers);
  return { json: out[0].json, log: m.log, vexa: m.log.filter(x => x.url.indexOf(API) === 0) };
}

let n = 0, f = 0;
function pruefe(name, ok, info) {
  n++; if (!ok) f++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + JSON.stringify(info).slice(0, 400)));
}

const ID = '00000000-0000-0000-0000-000000000000@00000000-0000-0000-0000-000000000000';
const FORMEN = [
  ['https', 'https://events.teams.microsoft.com/event/' + ID],
  ['http', 'http://events.teams.microsoft.com/event/' + ID],
  ['www.', 'https://www.events.teams.microsoft.com/event/' + ID],
  ['Grossbuchstaben', 'HTTPS://EVENTS.TEAMS.MICROSOFT.COM/EVENT/' + ID.toUpperCase()],
  ['gemischte Schreibung', 'https://Events.Teams.Microsoft.com/Event/' + ID],
  ['mit Parametern', 'https://events.teams.microsoft.com/event/' + ID + '?language=de-DE&p=Kc0001TEST&wd=1'],
  ['mit Anker', 'https://events.teams.microsoft.com/event/' + ID + '#/registration'],
  ['ohne Schema', 'events.teams.microsoft.com/event/' + ID],
  ['im Freitext', 'Webinar morgen um 10: https://events.teams.microsoft.com/event/' + ID + ' (bitte rein)'],
  ['nur der Host am Satzende', 'Das Webinar laeuft ueber events.teams.microsoft.com.'],
  ['Outlook-Sicherheitslink', 'https://eur02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fevents.teams.microsoft.com%2Fevent%2F'
    + encodeURIComponent(ID) + '&data=05%7C02%7C&reserved=0']
];
const MELDUNG = /^NOT POSSIBLE: this is a Teams webinar or town hall \(events\.teams\.microsoft\.com\)\. The meeting bot cannot join it, the service behind it only supports regular Teams meetings\. Way out: /;

(async () => {
  console.log('--- check_meeting_url erkennt jede Form, ohne Vexa zu fragen ---');
  for (const [name, link] of FORMEN) {
    const r = await run({ action: 'check_meeting_url', meeting_url: link });
    pruefe('check ' + name + ': NOT POSSIBLE mit Ausweg', MELDUNG.test(r.json.result || '') && r.json.error === undefined, r.json);
    pruefe('check ' + name + ': keine Anfrage an Vexa', r.vexa.length === 0, r.log);
  }

  console.log('--- deploy_meeting_bot erkennt jede Form, schickt keinen Bot ---');
  for (const [name, link] of FORMEN) {
    const r = await run({ action: 'deploy_meeting_bot', meeting_url: link, passcode: 'Kc0001TEST' });
    pruefe('deploy ' + name + ': NOT POSSIBLE, kein Bot', MELDUNG.test(r.json.error || '') && /NO bot was deployed\.$/.test(r.json.error), r.json);
    pruefe('deploy ' + name + ': keine Anfrage an Vexa (weder /meetings noch POST /bots)', r.vexa.length === 0, r.log);
  }
  const r0 = await run({ action: 'check_meeting_url', meeting_url: FORMEN[0][1] });
  pruefe('nur die Zugangsdaten werden gelesen, sonst nichts', r0.log.length === 1 && /template_credentials/.test(r0.log[0].url), r0.log);
  pruefe('der Ausweg nennt das Transkript als Datei', /transcript as a file \(Word or PDF\)/.test(r0.json.result) && /summarized\.$/.test(r0.json.result), r0.json.result);

  console.log('--- alles andere bleibt, wie es war ---');
  let r = await run({ action: 'check_meeting_url', meeting_url: 'https://teams.microsoft.com/meet/123456789012345?p=Kc0001TEST' });
  pruefe('normaler Teams-Link: USABLE wie bisher', /^USABLE: teams meeting 123456789012345 with passcode/.test(r.json.result), r.json);
  r = await run({ action: 'check_meeting_url', meeting_url: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_TESTTHREAD0001%40thread.v2/0?context=%7b%7d' });
  pruefe('meetup-join ohne Passcode: NOT USABLE wie bisher', /^NOT USABLE: Teams link without a passcode/.test(r.json.result), r.json);
  r = await run({ action: 'check_meeting_url', meeting_url: 'https://notevents.teams.microsoft.com/event/' + ID });
  pruefe('anderer Host (notevents.teams...): kein Webinar, die bisherige Meldung', /^NOT USABLE: this is not a meeting link I can read/.test(r.json.result), r.json);
  r = await run({ action: 'check_meeting_url', meeting_url: 'https://events.teams.microsoft.com.example.org/event/' + ID });
  pruefe('fremder Host mit dem Namen als Vorsilbe: kein Webinar, die bisherige Meldung', /^NOT USABLE: this is not a meeting link I can read/.test(r.json.result), r.json);
  r = await run({ action: 'check_meeting_url', meeting_url: 'Hier klicken, um an der Besprechung teilzunehmen' });
  pruefe('Text ohne Link: die bisherige Meldung', /^NOT USABLE: this is not a meeting link I can read/.test(r.json.result), r.json);
  r = await run({ action: 'check_meeting_url', meeting_url: 'Vortragende: https://teams.microsoft.com/meet/123456789012345?p=Kc0001TEST '
    + 'Publikum: https://events.teams.microsoft.com/event/' + ID });
  pruefe('ein lesbarer Meeting-Link daneben gewinnt wie bisher (nur Unlesbares wird geprueft)', /^USABLE: teams meeting 123456789012345/.test(r.json.result), r.json);
  r = await run({ action: 'deploy_meeting_bot', meeting_url: 'https://teams.microsoft.com/meet/123456789012345?p=Kc0001TEST' });
  pruefe('normaler Teams-Link: Bot geht raus wie bisher', /Bot deployed successfully/.test(r.json.result || '')
    && r.vexa.some(x => x.method === 'POST' && x.url === API + '/bots'), r.json);
  r = await run({ action: 'deploy_meeting_bot', meeting_url: 'zoom.example/kein-link' });
  pruefe('unlesbarer Link beim Einsatz: die bisherige Meldung', /^Could not parse meeting URL/.test(r.json.error || ''), r.json);
  r = await run({ action: 'deploy_meeting_bot' });
  pruefe('ohne Link: die bisherige Meldung', /meeting_url" is required/.test(r.json.error || ''), r.json);

  console.log('\n' + (n - f) + ' von ' + n + ' Faellen bestanden');
  process.exit(f ? 1 : 0);
})();
