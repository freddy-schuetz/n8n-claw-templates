'use strict';
// Tests fuer Confluence 1.10.0 (16.11.2026): Listen sagen in der ersten Zeile, ob sie vollstaendig
// sind (sonst GEKAPPT mit der sichtbaren Zahl), schneiden bei 12.000 Zeichen nach ganzen Zeilen,
// list_pages_in_space zeigt die zuletzt geaenderten Seiten zuerst. truncate setzt GEKUERZT an den
// Anfang und schneidet am Zeilenende. Vorher endeten Listen bei 25 ohne Hinweis und die Kuerzung
// stand englisch am Ende. Nur erfundene Werte.
// Aufruf: node templates/confluence/test/listen-kappung.test.js
const { eingabe, aufruf, laeufer, assert, ersteZeile, STRICHE } = require('./eingabe');

const SITE = 'example.atlassian.net';
const V2 = 'https://' + SITE + '/wiki/api/v2';
const V1 = 'https://' + SITE + '/wiki/rest/api';
const SPACE = '33001';
const P = '1000000005';

function eintraege(n, praefix, lang) {
  return Array.from({ length: n }, (_, i) => ({ id: String(1000000100 + i), title: praefix + ' ' + i + (lang ? ' ' + 'x'.repeat(lang) : ''),
    spaceId: SPACE, version: { number: 1 }, type: praefix === 'Blog' ? 'blogpost' : 'page', _links: { webui: '/spaces/AB/pages/' + (1000000100 + i) } }));
}
// opt: seiten, blogs, kinder, label, kommentare: { n, next, lang } oder Liste; blogWirft
function makeHelpers(opt) {
  const log = [];
  async function httpRequest(req) {
    const url = String(req.url);
    const method = (req.method || 'GET').toUpperCase();
    if (url.includes('/rest/v1/template_credentials')) return [
      { cred_key: 'atlassian_email', cred_value: 'b@example.com' }, { cred_key: 'atlassian_api_token', cred_value: 't' },
      { cred_key: 'atlassian_site', cred_value: SITE }];
    log.push(method + ' ' + url);
    const antwort = (k, liste) => ({ results: liste, _links: k && k.next ? { next: '/wiki/api/v2/weiter?cursor=abc' } : {} });
    let m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/spaces\/33001\/(pages|blogposts)\?limit=(\d+)&sort=-modified-date$/);
    if (method === 'GET' && m) {
      if (m[1] === 'blogposts' && opt.blogWirft) throw new Error('Request failed with status code 404');
      const k = m[1] === 'pages' ? opt.seiten : opt.blogs;
      return antwort(k, eintraege(Math.min(k ? k.n : 0, Number(m[2])), m[1] === 'pages' ? 'Seite' : 'Blog', k && k.lang));
    }
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/pages\/(\d+)\/children\?limit=(\d+)$/);
    if (method === 'GET' && m) return antwort(opt.kinder, eintraege(Math.min(opt.kinder.n, Number(m[2])), 'Unterseite', opt.kinder.lang));
    if (method === 'GET' && url.startsWith(V1 + '/content/search?')) {
      const lim = Number((url.match(/[?&]limit=(\d+)/) || [])[1]);
      const r = antwort(opt.label, eintraege(Math.min(opt.label.n, lim), 'Treffer', opt.label.lang));
      if (opt.label.next) r._links = { next: '/rest/api/content/search?cursor=abc' };
      return r;
    }
    m = url.match(/^https:\/\/example\.atlassian\.net\/wiki\/api\/v2\/pages\/(\d+)\/footer-comments\?body-format=storage&limit=50$/);
    if (method === 'GET' && m) {
      const k = opt.kommentare;
      return antwort(k, k.texte.map((t, i) => ({ id: String(700 + i), body: { storage: { value: t } } })));
    }
    if (method === 'GET' && url.startsWith(V2 + '/pages?title=')) return { results: eintraege(opt.titel.n, 'Titelseite', opt.titel.lang) };
    throw new Error('unerwarteter Aufruf: ' + method + ' ' + url);
  }
  return { helpers: { httpRequest }, log };
}
async function run(werkzeug, roh, opt) {
  const m = makeHelpers(opt);
  const json = await aufruf(eingabe(werkzeug, roh), m.helpers);
  return { json, log: m.log, out: json.result || '', erste: ersteZeile(json.result || json.error) };
}
const listenZeilen = out => out.split('\n').filter(z => z.startsWith('  ['));

const { test, start } = laeufer();

test('1. list_pages_in_space: Seiten mit next, Blogbeitraege ohne; Abfrage traegt sort=-modified-date', async () => {
  const r = await run('list_pages_in_space', { space_id: SPACE }, { seiten: { n: 40, next: true }, blogs: { n: 1 } });
  assert(r.erste === 'GEKAPPT: 25 Seiten gezeigt, es gibt weitere (zuletzt geaenderte zuerst). Mehr mit limit bis 100. Blogbeitraege: 1, vollstaendig.', r.erste);
  assert(r.log.length === 2 && r.log.every(l => l.endsWith('&sort=-modified-date')), r.log.join(' | '));
  assert(r.out.split('\n')[1] === 'Inhalte im Bereich ' + SPACE + ' (zuletzt geaenderte zuerst):', r.out.split('\n')[1]);
  assert(listenZeilen(r.out).length === 26, 'Zeilen ' + listenZeilen(r.out).length);
});

test('2. list_pages_in_space ohne next: beide vollstaendig', async () => {
  const r = await run('list_pages_in_space', { space_id: SPACE }, { seiten: { n: 3 }, blogs: { n: 1 } });
  assert(r.erste === 'Seiten: 3, vollstaendig. Blogbeitraege: 1, vollstaendig.', r.erste);
});

test('3. nur die Blogbeitraege gekappt: GEKAPPT steht trotzdem ganz vorn', async () => {
  const r = await run('list_pages_in_space', { space_id: SPACE }, { seiten: { n: 2 }, blogs: { n: 30, next: true } });
  assert(r.erste === 'GEKAPPT: 25 Blogbeitraege gezeigt, es gibt weitere (zuletzt geaenderte zuerst). Mehr mit limit bis 100. Seiten: 2, vollstaendig.', r.erste);
});

test('4. limit 100 mit next: kein Rat zu einem hoeheren limit; content_type page fragt nur Seiten', async () => {
  const r = await run('list_pages_in_space', { space_id: SPACE, limit: '100', content_type: 'page' }, { seiten: { n: 150, next: true } });
  assert(r.erste === 'GEKAPPT: 100 Seiten gezeigt, es gibt weitere (zuletzt geaenderte zuerst). Mehr als 100 auf einmal liefert dieses Werkzeug nicht.', r.erste);
  assert(r.log.length === 1 && r.log[0] === 'GET ' + V2 + '/spaces/' + SPACE + '/pages?limit=100&sort=-modified-date', r.log.join(' | '));
});

test('5. limit 100 mit langen Titeln: bei 12.000 am Zeilenende geschnitten, gezeigt N von M', async () => {
  const r = await run('list_pages_in_space', { space_id: SPACE, limit: '100' }, { seiten: { n: 100, next: true, lang: 150 }, blogs: { n: 0 } });
  const z = listenZeilen(r.out);
  const m = r.erste.match(/^GEKAPPT: wegen der Laenge gezeigt (\d+) von 100 Seiten, es gibt weitere \(zuletzt geaenderte zuerst\)\. Die Liste ist nicht vollstaendig\. Blogbeitraege: 0, vollstaendig\.$/);
  assert(m, r.erste);
  assert(Number(m[1]) === z.length && z.length > 30 && z.length < 100, 'gezeigt ' + m[1] + ', sichtbar ' + z.length);
  const liste = r.out.split('\n').slice(2).join('\n');
  assert(liste.length <= 12000, 'Liste ' + liste.length);
  assert(z.every(x => /^  \[\d+\] Seite \d+ x+ \(page\)  https:\/\/example\.atlassian\.net\/wiki\/spaces\/AB\/pages\/\d+$/.test(x)), 'Zeile abgeschnitten');
  assert(!/Mehr mit limit/.test(r.erste), 'Rat zu limit trotz Laengengrenze');
});

test('6. list_children mit und ohne next', async () => {
  const mit = await run('list_children', { page_id: P }, { kinder: { n: 30, next: true } });
  assert(mit.erste === 'GEKAPPT: 25 Unterseiten gezeigt, es gibt weitere. Mehr mit limit bis 100.', mit.erste);
  assert(mit.out.split('\n')[1] === 'Unterseiten von Seite ' + P + ':' && listenZeilen(mit.out).length === 25, mit.out.slice(0, 300));
  const ohne = await run('list_children', { page_id: P }, { kinder: { n: 4 } });
  assert(ohne.erste === 'Unterseiten: 4, vollstaendig.', ohne.erste);
  const lang = await run('list_children', { page_id: P, limit: '100' }, { kinder: { n: 100, lang: 200 } });
  assert(/^GEKAPPT: wegen der Laenge gezeigt \d+ von 100 Unterseiten\. Die Liste ist nicht vollstaendig\.$/.test(lang.erste), lang.erste);
});

test('7. search_by_label mit und ohne next', async () => {
  const mit = await run('search_by_label', { label: 'protokoll' }, { label: { n: 25, next: true } });
  assert(mit.erste === 'GEKAPPT: 25 Treffer gezeigt, es gibt weitere. Mehr mit limit bis 100.', mit.erste);
  assert(mit.out.split('\n')[1] === 'Inhalte mit dem Label "protokoll":', mit.out.split('\n')[1]);
  const ohne = await run('search_by_label', { label: 'protokoll' }, { label: { n: 3 } });
  assert(ohne.erste === 'Treffer: 3, vollstaendig.', ohne.erste);
  const voll = await run('search_by_label', { label: 'protokoll', limit: '100' }, { label: { n: 100, next: true } });
  assert(voll.erste === 'GEKAPPT: 100 Treffer gezeigt, es gibt weitere. Mehr als 100 auf einmal liefert dieses Werkzeug nicht.', voll.erste);
});

test('8. list_comments_on_page mit und ohne next; ein zu langer erster Kommentar kommt gekuerzt', async () => {
  const ohne = await run('list_comments_on_page', { page_id: P }, { kommentare: { texte: ['<p>Eins</p>', '<p>Zwei</p>'] } });
  assert(ohne.erste === 'Kommentare: 2, vollstaendig.', ohne.erste);
  assert(ohne.out.split('\n')[1] === 'Kommentare zu Seite ' + P + ':' && ohne.out.includes('  [700] Eins') && ohne.out.includes('  [701] Zwei'), ohne.out);
  const mit = await run('list_comments_on_page', { page_id: P }, { kommentare: { next: true, texte: Array.from({ length: 50 }, (_, i) => '<p>K' + i + '</p>') } });
  assert(mit.erste === 'GEKAPPT: 50 Kommentare gezeigt, es gibt weitere. Mehr als 50 auf einmal liefert dieses Werkzeug nicht.', mit.erste);
  const absatz = '<p>' + 'Satz mit einigen Woertern. '.repeat(20) + '</p>';
  const langer = await run('list_comments_on_page', { page_id: P }, { kommentare: { texte: [absatz.repeat(60), '<p>Kurz</p>'] } });
  assert(/^GEKUERZT: Der erste Kommentar ist nach \d+ von \d+ Zeichen abgeschnitten\. GEKAPPT: wegen der Laenge gezeigt 1 von 2 Kommentaren\. Die Liste ist nicht vollstaendig\.$/.test(langer.erste), langer.erste);
  assert(langer.out.length < 12600 && !langer.out.includes('Kurz'), 'Laenge ' + langer.out.length);
  const viele = await run('list_comments_on_page', { page_id: P }, { kommentare: { texte: Array.from({ length: 20 }, () => absatz.repeat(4)) } });
  const m = viele.erste.match(/^GEKAPPT: wegen der Laenge gezeigt (\d+) von 20 Kommentaren\. Die Liste ist nicht vollstaendig\.$/);
  assert(m && viele.out.split('\n  [').length - 1 === Number(m[1]), viele.erste);
});

test('9. truncate: GEKUERZT vorn, Schnitt am Zeilenende (get_page_by_title mit vielen Treffern)', async () => {
  const r = await run('get_page_by_title', { title: 'Titelseite' }, { titel: { n: 60, lang: 80 } });
  const m = r.erste.match(/^GEKUERZT: Ausgabe nach (\d+) von (\d+) Zeichen abgeschnitten\.$/);
  assert(m, r.erste);
  const rest = r.out.slice(r.erste.length + 1);
  assert(rest.length === Number(m[1]) && Number(m[1]) <= 5000 && Number(m[1]) > 3000 && Number(m[2]) > 5000, 'Laengen ' + rest.length + ' ' + m[1] + ' ' + m[2]);
  assert(/\)  https:\/\/example\.atlassian\.net\/wiki\/spaces\/AB\/pages\/\d+$/.test(rest), 'Schnitt nicht am Zeilenende: ' + JSON.stringify(rest.slice(-60)));
  assert(!/truncated/.test(r.out), 'englischer Hinweis noch da');
  const kurz = await run('get_page_by_title', { title: 'Titelseite' }, { titel: { n: 2 } });
  assert(!/GEKUERZT/.test(kurz.out) && /^Pages matching title "Titelseite" \(2\):/.test(kurz.out), kurz.out);
});

test('10. kein Gedankenstrich in den Kopfzeilen der Listen', async () => {
  const faelle = [
    await run('list_pages_in_space', { space_id: SPACE }, { seiten: { n: 40, next: true }, blogs: { n: 1 } }),
    await run('list_children', { page_id: P }, { kinder: { n: 30, next: true } }),
    await run('search_by_label', { label: 'x' }, { label: { n: 30, next: true } }),
    await run('list_comments_on_page', { page_id: P }, { kommentare: { next: true, texte: ['<p>a</p>'] } }),
  ];
  for (const r of faelle) assert(!STRICHE.test(r.out.split('\n').slice(0, 2).join('\n')), r.erste);
});

start();
