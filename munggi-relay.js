#!/usr/bin/env node
/* ============================================================
   Munggi-App – Sitzungs-Server («Feldserver») für die Mehrplatz-Arbeit im LAN
   ------------------------------------------------------------
   Broadcast-Relay: leitet jede Nachricht an die anderen Geräte im
   selben Raum weiter. Keine Internet-Verbindung wird benutzt.
   Gespeichert wird je Raum das Gedächtnis (letzter Stand der Lage,
   letzte Position je Gerät, Nachrichten 24 h) im Ordner sitzungen/ –
   siehe --data und --halten.

   T246: Derselbe Port nimmt Klartext (ws://, PCs/EXE/Datei) UND TLS
   (wss://, Handys mit der https-PWA) an – das erste Byte entscheidet.
   Über https liefert der Server auf Wunsch auch die PWA aus (--www),
   auf Port+1 eine unverschlüsselte Hilfsseite mit dem Zertifikat und
   der Installationsanleitung für iPhone/Android (feldserver-anleitung.html).

   Start:      node munggi-relay.js [Port] [Einsatzcode] [Optionen]
   Beispiel:   node munggi-relay.js 8765 ALPHA1 --www ./pwa
   Ohne Einsatzcode würfelt der Server einen (8 Zeichen) und zeigt ihn beim Start an (T576: kein Vorgabe-Code mehr).
   Optionen:
     --www <Ordner>        PWA-Dateien (index.html, sw.js, manifest, Icons) über https ausliefern
     --cert <pem> --key <pem>   eigenes Zertifikat/Schlüssel (sonst: feldserver-zertifikat.pem
                           und feldserver-schluessel.pem neben diesem Skript; fehlen sie, werden
                           sie mit openssl erzeugt – oder aus --cert-dir gelesen, z. B. dem
                           Ordner KOCOA-Daten neben der Windows-EXE)
     --cert-dir <Ordner>   Ordner mit feldserver-zertifikat.pem / feldserver-schluessel.pem
     --no-tls              nur Klartext (wie vor T246)
     --kurz                T576: Einsatz- und Leitungs-Codes unter 8 Zeichen zulassen (nur Übung und Tests; nicht mit --internet)
     --halten <Tage>       T576: Raum-Gedächtnis ohne Änderung seit so vielen Tagen löschen (Standard 30, 0 = nie)
     --rooms A,B,C         T432: mehrere Räume (Einsatzcodes) auf einem Server; der 2. Positionsparameter
                           ist der erste Raum. Nachrichten bleiben im Raum.
     --open                T432: jeder neue Einsatzcode eröffnet einen Raum (Übungsbetrieb)
     --lead <Code>         T432: Leitungs-Code – damit verbundene Teilnehmer (?lead=…) verwalten Räume
     --data <Ordner>       T432: Raum-Gedächtnis (letzter Lage-Schnappschuss je Raum) – Standard: sitzungen/ neben dem Skript
     --welt <Ordner>       T436: Weltkarten (*.pmtiles) – liefert /welt/index.json und /welt/<datei> mit Bereichsanfragen
                           (Haupt- und Hilfsport); Standard: welt/ neben dem Skript
     --snapsec <s>         T432: Abstand der Schnappschuss-Anfragen an den Lage-Inhaber (Standard 120 s)
     --internet            T536: Betrieb im Internet hinter einem Proxy mit Zertifikat (schliesst --no-tls ein):
                           Einsatzcode nur noch im Kopf der Verbindung (nicht in der Adresse), Sperre nach
                           Fehlversuchen je Adresse, nur verschlüsselte Sitzungen (Passphrase Pflicht), /welt/ und
                           /karten/ nur mit Code, keine Auskunft über den Server (/status, Startseite, Hilfsport)
     --karten <Ordner>     T537: Kartenpakete zum Abholen (/karten/index.json, /karten/<datei> mit Bereichsanfragen);
                           Standard: karten/ neben dem Skript
     --drohne <Adresse>    T563: Drohnenbild – Adresse des Umsetzers (MediaMTX), z. B. http://192.168.1.20:8889. Der Server
                           reicht nur den kurzen Abruf (/drohne/<Name>/whep: Angebot, Antwort, Abmeldung) an genau diese
                           Adresse weiter, nur mit Einsatzcode; das Bild läuft danach direkt vom Umsetzer zum Gerät.
                           Nicht im Betrieb --internet.
   (Hinweis: In der Windows-EXE ist derselbe Server eingebaut –
   dieses Skript braucht es nur für Browser-/PWA-Hosts oder Tests.)
   T432: Räume – ein Host für mehrere Teams/Det. Je Raum eigener Einsatzcode, eigene Teilnehmerliste, eigenes
   Gedächtnis: der Server fragt den Lage-Inhaber periodisch nach einem Schnappschuss (snap_req, actor «relay»),
   hält ihn im Speicher und als Datei und beantwortet damit Beitritte in leere Räume. Begrüssung {"t":"relay",…}
   beim Verbinden; Leitung (lead) steuert Räume per {"t":"relay_ctl",…} und erhält {"t":"relay_rooms",…}.
   T310: Betrieb im Internet (Mobilfunk) – hinter einem Reverse-Proxy mit
   Zertifikat (z. B. Caddy, siehe ANLEITUNG-RELAY-INTERNET.md) mit --no-tls
   starten; Pfade in der Adresse sind erlaubt (nur ?code= zählt); Klartext-Ping
   {"t":"ping"} wird dem Absender mit {"t":"pong"} beantwortet; TCP-Keepalive.
   T536: Vorhalten – je Raum merkt sich der Server die letzte Position je Gerät und die Nachrichten der letzten 24 h
   (in verschlüsselten Räumen nur die Hülle) und liefert sie einem Gerät, sobald es sich meldet. Begrüssung v: 4 mit
   hold: 1; ältere App-Stände übergehen das. Der Einsatzcode kann im Kopf «Sec-WebSocket-Protocol» stehen
   (munggi, c.<Code base64url>, l.<Leitungs-Code base64url>) – mit --internet nur noch dort.
   T576 (Befund Sicherheit, Etappe 4): kein Vorgabe-Code, Mindestlänge 8, Sperre nach Fehlversuchen auch im eigenen Netz,
   /karten/ immer nur mit Code, Kennung (actor) an die Verbindung gebunden, Raum-Dateien ohne Code im Namen und mit Ablauf,
   Protokoll ohne Codes.
   ============================================================ */
'use strict';
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const argv = process.argv.slice(2);
const opt = {};
const pos = [];
for (let i = 0; i < argv.length; i++){
  const a = argv[i];
  if (a.startsWith('--')){ const k = a.slice(2); if (k === 'no-tls'){ opt.noTls = true; } else if (k === 'kurz'){ opt.kurz = true; } else if (k === 'open'){ opt.open = true; } else if (k === 'internet'){ opt.internet = true; opt.noTls = true; } else { opt[k] = argv[++i]; } }
  else pos.push(a);
}
const PORT = parseInt(pos[0], 10) || 8765;
/* T576: kein Vorgabe-Code – fehlt er, würfelt der Server einen und zeigt ihn beim Start an */
function zufallsCode(){ const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const b = crypto.randomBytes(8); let s = ''; for (let i = 0; i < 8; i++) s += A[b[i] % A.length]; return s; }
const CODE_GEWUERFELT = !(pos[1] || opt.code || process.env.MUNGGI_CODE || '').trim();
const CODE = (pos[1] || opt.code || process.env.MUNGGI_CODE || '').trim() || zufallsCode();   /* T536: auch aus der Umgebung (MUNGGI_CODE, MUNGGI_LEAD) – steht dann nicht in der Prozessliste */
/* T322: ein unerwarteter Fehler darf den Feldserver nicht mehr beenden – protokollieren und weiterlaufen */
process.on('uncaughtException', e => { try { console.error(new Date().toISOString(), '! Unerwarteter Fehler (Dienst läuft weiter):', e && e.stack || e); } catch (e2) {} });
process.on('unhandledRejection', e => { try { console.error(new Date().toISOString(), '! Unbehandelte Zusage:', e && e.stack || e); } catch (e2) {} });
const HELPER_PORT = PORT + 1;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const clients = new Set();
const HERE = __dirname;
const INTERNET = !!opt.internet;   /* T536 */
/* T576: Mindestlänge der Codes. --kurz (oder MUNGGI_KURZ=1) hebt sie für Übung und Tests auf – nie im Internet-Betrieb. */
const CODE_MIN = 8; const KURZ = !INTERNET && (!!opt.kurz || process.env.MUNGGI_KURZ === '1');
function codeLang(c){ return KURZ || String(c || '').length >= CODE_MIN; }
/* T536: Sperre nach Fehlversuchen je Adresse. Internet-Betrieb: 8 falsche Codes in 10 min → 15 min gesperrt.
   T576: auch im eigenen Netz, dort milder (10 in 1 min → 2 min) – ein Tippfehler mit Wiederholungen der App sperrt nicht lange aus,
   Durchprobieren bleibt aussichtslos (höchstens 10 Versuche je 2 min und Adresse). */
const FAIL_MAX = INTERNET ? 8 : 10, FAIL_WIN = INTERNET ? 10 * 60000 : 60000, FAIL_LOCK = INTERNET ? 15 * 60000 : 2 * 60000; const fails = new Map();
function failGet(ip){ const f = fails.get(ip); if (!f) return null; const now = Date.now(); if (f.until && now < f.until) return f; if (now - f.first > FAIL_WIN && !(f.until && now < f.until)){ fails.delete(ip); return null; } return f; }
function failLocked(ip){ const f = failGet(ip); return !!(f && f.until && Date.now() < f.until); }
function failAdd(ip){ let f = failGet(ip); if (!f){ f = { n: 0, first: Date.now(), until: 0 }; fails.set(ip, f); } f.n++; if (f.n >= FAIL_MAX && !f.until){ f.until = Date.now() + FAIL_LOCK; console.log(new Date().toISOString(), '! Adresse nach ' + f.n + ' Fehlversuchen für ' + Math.round(FAIL_LOCK / 60000) + ' min gesperrt'); } if (fails.size > 5000){ const k = fails.keys().next().value; fails.delete(k); } }
function clientIp(sock, head){ let ip = String(sock.remoteAddress || ''); if (INTERNET && /^(::ffff:)?127\.|^::1$/.test(ip)){ const m = /^x-forwarded-for:\s*(.+)$/im.exec(head || ''); if (m){ const l = m[1].split(',').map(x => x.trim()).filter(Boolean); if (l.length) ip = l[l.length - 1]; } } return ip.slice(0, 64); }
function b64urlDec(t){ try { return Buffer.from(String(t).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch (e){ return ''; } }
function codeOk(code){ return !!code && (rooms.has(code) || (!!LEAD && code === LEAD)); }

/* ---------- T432: Räume ---------- */
const rooms = new Map();                       /* code -> { code, name, clients:Set, snap, snapAt, dirty, d2t, t2d, lastAsk, lastWrite } */
let OPEN = !!opt.open;
const LEAD = (opt.lead || process.env.MUNGGI_LEAD || '').trim();
const SNAP_SEC = Math.max(2, parseInt(opt.snapsec, 10) || 120);
const DATA_DIR = opt.data ? path.resolve(opt.data) : (opt['cert-dir'] ? path.join(opt['cert-dir'], 'sitzungen') : path.join(HERE, 'sitzungen'));
const WELT_DIR = opt.welt ? path.resolve(opt.welt) : (opt['cert-dir'] ? path.join(opt['cert-dir'], 'welt') : path.join(HERE, 'welt'));   /* T436 */
function codeTag(code){ let h = 5381; const str = String(code || ''); for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function safeName(code){ return String(code).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60); }
/* T576: der Dateiname verrät den Code nicht mehr (Kennwert statt Code); Dateien im alten Namen werden beim ersten Lesen umgezogen */
function roomFile(code){ return path.join(DATA_DIR, 'r' + crypto.createHash('sha1').update('munggi-raum:' + String(code)).digest('hex').slice(0, 24) + '.snap.json'); }
function roomFileAlt(code){ return path.join(DATA_DIR, safeName(code) + '.snap.json'); }
function roomWeg(code){ try { fs.unlinkSync(roomFile(code)); } catch (e) {} try { fs.unlinkSync(roomFileAlt(code)); } catch (e) {} }
function raumName(r){ return '«' + (r.name ? r.name + ' · ' : '') + '#' + codeTag(r.code) + '»'; }   /* fürs Protokoll: nie der Code */
function roomGet(code, create, name){
  let r = rooms.get(code);
  if (!r && create){
    r = { code, name: name || '', clients: new Set(), snap: null, snapAt: 0, dirty: false, d2t: false, t2d: true, lastAsk: Date.now(), lastWrite: 0, pos: new Map(), msgs: [], holdDirty: false };   /* erste Gedächtnis-Anfrage erst nach SNAP_SEC */
    let alt = false;
    try { const rf = fs.existsSync(roomFile(code)) ? roomFile(code) : (fs.existsSync(roomFileAlt(code)) ? (alt = true, roomFileAlt(code)) : ''); if (rf){ const j = JSON.parse(fs.readFileSync(rf, 'utf8')); if (j && j.code !== undefined && String(j.code) !== String(code)) throw new Error('fremde Datei'); if (j && typeof j.snap === 'string'){ r.snap = j.snap; r.snapAt = j.snapAt || 0; } if (j && j.name && !r.name) r.name = j.name; if (j && typeof j.d2t === 'boolean') r.d2t = j.d2t; if (j && typeof j.t2d === 'boolean') r.t2d = j.t2d;
        if (j && Array.isArray(j.pos)) j.pos.slice(0, HOLD_POS_MAX).forEach(x => { if (x && typeof x.a === 'string' && typeof x.m === 'string') r.pos.set(x.a, { m: x.m, at: +x.at || 0 }); });
        if (j && Array.isArray(j.msgs)) r.msgs = j.msgs.filter(x => x && typeof x.m === 'string').slice(-HOLD_MSG_MAX).map(x => ({ m: x.m, at: +x.at || 0 })); } } catch (e) {}
    rooms.set(code, r);
    if (alt){ roomPersist(r, true); try { fs.unlinkSync(roomFileAlt(code)); } catch (e) {} }
    console.log(new Date().toISOString(), '· Raum ' + raumName(r) + (r.snap ? ' (Stand vom ' + new Date(r.snapAt).toLocaleString('de-CH') + ')' : ''));
  }
  return r || null;
}
/* T536: Vorhalten – letzte Position je Gerät (bis zur nächsten) und Nachrichten der letzten 24 h */
const HOLD_POS_MAX = 500, HOLD_MSG_MAX = 200, HOLD_MSG_AGE = 24 * 3600 * 1000, HOLD_BYTES = 8192;
function holdPrune(r){ const lim = Date.now() - HOLD_MSG_AGE; while (r.msgs.length && (r.msgs[0].at < lim || r.msgs.length > HOLD_MSG_MAX)) r.msgs.shift(); }
function holdPos(r, actor, msg){ if (!actor || msg.length > HOLD_BYTES) return; if (!r.pos.has(actor) && r.pos.size >= HOLD_POS_MAX) return; r.pos.set(actor, { m: msg, at: Date.now() }); r.holdDirty = true; }
function holdMsg(r, msg){ if (msg.length > HOLD_BYTES) return; r.msgs.push({ m: msg, at: Date.now() }); holdPrune(r); r.holdDirty = true; }
/* aufbewahrte Nachricht für die Zustellung kennzeichnen: rs = vom Server, ra = Alter in ms (die Uhr des Empfängers spielt keine Rolle) */
function holdMark(m, at){ const ra = Math.max(0, Date.now() - at); if (/^\{"e":1,/.test(m)) return '{"e":1,"rs":1,"ra":' + ra + ',' + m.slice(7); try { const o = JSON.parse(m); o.rs = 1; o.ra = ra; return JSON.stringify(o); } catch (e){ return null; } }
function holdServe(r, sock){
  holdPrune(r); let n = 0;
  for (const [a, x] of r.pos){ if (a === sock.actor) continue; const out = holdMark(x.m, x.at); if (out){ sendTo(sock, out); n++; } }
  for (const x of r.msgs){ const out = holdMark(x.m, x.at); if (out){ sendTo(sock, out); n++; } }
  return n;
}
function roomPersist(r, force){
  const now = Date.now(); if (!force && now - r.lastWrite < 30000) return; r.lastWrite = now; r.holdDirty = false; holdPrune(r);
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(roomFile(r.code), JSON.stringify({ code: r.code, name: r.name, snapAt: r.snapAt, d2t: r.d2t, t2d: r.t2d, snap: r.snap, pos: Array.from(r.pos, ([a, x]) => ({ a, m: x.m, at: x.at })), msgs: r.msgs })); } catch (e){ console.log(new Date().toISOString(), '! Raum-Datei nicht schreibbar: ' + (e.message || e)); }
}
function roomInfo(r){ return { code: r.code, name: r.name, n: r.clients.size, snapAt: r.snapAt, hasSnap: !!r.snap, d2t: r.d2t, t2d: r.t2d }; }
function roomsMsg(){ return JSON.stringify({ t: 'relay_rooms', open: OPEN, lead: !!LEAD, snapSec: SNAP_SEC, rooms: Array.from(rooms.values()).map(roomInfo) }); }
function snapStore(r, obj){
  try { const o = Object.assign({}, obj); o.actor = 'relay'; delete o.to; r.snap = JSON.stringify(o); r.snapAt = Date.now(); r.dirty = false; roomPersist(r, false); } catch (e) {}
}
/* T474: verschlüsselte Räume – der Server kann den Schnappschuss nicht lesen, bewahrt aber die Hülle auf und reicht sie weiter.
   Die Hülle beginnt mit {"e":1,…; Empfänger und Herkunftsvermerk (rs = vom Server, relayAt) werden vorn eingesetzt, ohne sie zu zerlegen. */
function snapStoreEnc(r, msg){ r.snap = msg.replace(/"to"\s*:\s*"[^"]{0,40}"\s*,/, ''); r.snapAt = Date.now(); r.dirty = false; roomPersist(r, false); }
function snapServe(r, toActor){
  try {
    if (/^\{"e":1,/.test(r.snap)) return '{"e":1,"to":' + JSON.stringify(String(toActor)) + ',"rs":1,"relayAt":' + r.snapAt + ',' + r.snap.slice(7);
    const o = JSON.parse(r.snap); o.to = toActor; o.actor = 'relay'; o.relayAt = r.snapAt; o.ct = codeTag(r.code); return JSON.stringify(o);
  } catch (e){ return null; }
}
function roomClose(r){ for (const c of r.clients){ try { c.end(Buffer.from([0x88, 0])); } catch (e) {} try { c.destroy(); } catch (e) {} } rooms.delete(r.code); roomWeg(r.code); console.log(new Date().toISOString(), '· Raum ' + raumName(r) + ' geschlossen'); }
function roomClear(r){ r.snap = null; r.snapAt = 0; r.dirty = false; r.pos.clear(); r.msgs = []; r.holdDirty = false; roomWeg(r.code); }
/* Leitung: Räume verwalten */
function relayCtl(sock, m){
  if (!sock.lead){ sendText(sock, JSON.stringify({ t: 'relay_err', msg: 'Keine Leitungsrechte' })); return; }
  const op = String(m.op || ''); const code = String(m.room || '').trim().slice(0, 40);
  if (op === 'add' && code && !codeLang(code)){ sendText(sock, JSON.stringify({ t: 'relay_err', code: 'kurz', msg: 'Einsatzcode zu kurz – mindestens ' + CODE_MIN + ' Zeichen' })); return; }
  if (op === 'add' && code){ const r = roomGet(code, true, String(m.name || '').slice(0, 60)); if (m.name) r.name = String(m.name).slice(0, 60); roomPersist(r, true); }
  else if (op === 'close' && code){ const r = rooms.get(code); if (r && r !== sock.room) roomClose(r); }
  else if (op === 'clear' && code){ const r = rooms.get(code); if (r) roomClear(r); }
  else if (op === 'set' && code){ const r = rooms.get(code); if (r){ if (typeof m.d2t === 'boolean') r.d2t = m.d2t; if (typeof m.t2d === 'boolean') r.t2d = m.t2d; if (typeof m.name === 'string') r.name = m.name.slice(0, 60); roomPersist(r, true); } }
  else if (op === 'open'){ OPEN = !!m.open; }
  sendText(sock, roomsMsg());
  for (const c of clients) if (c !== sock && c.lead) sendText(c, roomsMsg());
}
/* Gedächtnis auffrischen: Lage-Inhaber je Raum periodisch um einen Schnappschuss bitten */
function snapAsk(r){ r.lastAsk = Date.now(); const ask = JSON.stringify({ t: 'snap_req', actor: 'relay', any: 1, ct: codeTag(r.code) }); for (const c of r.clients) sendTo(c, ask); }
setInterval(() => {
  const now = Date.now();
  for (const r of rooms.values()){
    if (r.holdDirty && now - r.lastWrite >= 30000) roomPersist(r, false);   /* T536 */
    if (!r.clients.size || !r.dirty || now - r.lastAsk < SNAP_SEC * 1000) continue;
    snapAsk(r);
  }
}, 1000);
/* T576: Ablauf – Raum-Gedächtnis, das seit HALTEN Tagen nicht mehr geändert wurde, wird gelöscht (Datei und Speicher; der Raum selbst bleibt) */
const HALTEN = opt.halten !== undefined && isFinite(parseFloat(opt.halten)) ? Math.max(0, parseFloat(opt.halten)) : 30;
function ablauf(){
  if (!HALTEN) return 0; const lim = Date.now() - HALTEN * 86400000; let n = 0;
  try { for (const f of fs.readdirSync(DATA_DIR)){ if (!/\.snap\.json$/.test(f)) continue; const pf = path.join(DATA_DIR, f); try { if (fs.statSync(pf).mtimeMs < lim){ fs.unlinkSync(pf); n++; } } catch (e) {} } } catch (e) {}
  for (const r of rooms.values()){ if (r.clients.size) continue; const neu = Math.max(r.snapAt || 0, r.lastWrite || 0, ...Array.from(r.pos.values(), x => x.at || 0), ...r.msgs.map(x => x.at || 0)); if ((r.snap || r.pos.size || r.msgs.length) && neu < lim){ r.snap = null; r.snapAt = 0; r.dirty = false; r.pos.clear(); r.msgs = []; r.holdDirty = false; } }
  if (n) console.log(new Date().toISOString(), '· Ablauf: ' + n + ' Raum-Datei' + (n === 1 ? '' : 'en') + ' älter als ' + HALTEN + ' Tage gelöscht');
  return n;
}
setInterval(ablauf, 6 * 3600000).unref();
process.on('SIGINT', () => { for (const r of rooms.values()) if (r.snap || r.pos.size || r.msgs.length) roomPersist(r, true); process.exit(0); });
process.on('SIGTERM', () => { for (const r of rooms.values()) if (r.snap || r.pos.size || r.msgs.length) roomPersist(r, true); process.exit(0); });
(function roomsInit(){
  const list = String(opt.rooms || '').split(',').map(x => x.trim()).filter(Boolean);
  if (INTERNET && CODE_GEWUERFELT){ console.log(' ABBRUCH: Internet-Betrieb braucht einen eigenen Einsatzcode (2. Argument, --code oder MUNGGI_CODE).'); process.exit(2); }
  const kurz = [CODE].concat(list).filter(c => !codeLang(c));
  if (kurz.length || (LEAD && !codeLang(LEAD))){
    console.log(' ABBRUCH: Einsatz- und Leitungs-Codes brauchen mindestens ' + CODE_MIN + ' Zeichen' + (INTERNET ? '.' : ' (für Übung und Tests: --kurz).')); process.exit(2); }
  ablauf();
  roomGet(CODE, true); list.forEach(c => roomGet(c, true));
  if (OPEN){ try { fs.readdirSync(DATA_DIR).forEach(f => { if (!/\.snap\.json$/.test(f)) return; try { const j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); if (j && j.code && codeLang(j.code)) roomGet(String(j.code), true); } catch (e) {} }); } catch (e) {} }
})();

/* ---------- lokale Adressen ---------- */
function localIps(){
  const ips = ['127.0.0.1', '192.168.137.1'];
  try {
    for (const list of Object.values(os.networkInterfaces())) for (const it of list)
      if (it.family === 'IPv4' || it.family === 4) if (!ips.includes(it.address)) ips.push(it.address);
  } catch (e) {}
  return ips;
}
function mainIp(){
  const all = localIps().filter(ip => ip !== '127.0.0.1');
  return all.find(ip => ip.startsWith('192.168.') && ip !== '192.168.137.1') || all.find(ip => ip.startsWith('10.')) || all[1] || all[0] || '127.0.0.1';
}

/* ---------- Zertifikat ---------- */
function loadCert(){
  if (opt.noTls) return null;
  if (opt.cert && opt.key) return { cert: fs.readFileSync(opt.cert), key: fs.readFileSync(opt.key), from: opt.cert };
  const dirs = [opt['cert-dir'], HERE, path.join(HERE, 'KOCOA-Daten')].filter(Boolean);
  for (const d of dirs){
    const c = path.join(d, 'feldserver-zertifikat.pem'), k = path.join(d, 'feldserver-schluessel.pem');
    if (fs.existsSync(c) && fs.existsSync(k)){
      const known = (() => { try { return fs.readFileSync(path.join(d, 'feldserver-adressen.txt'), 'utf8').split(/\r?\n/); } catch (e){ return null; } })();
      if (known && !known.includes(mainIp()) && d === HERE){ console.log(' Zertifikat enthält die aktuelle Adresse ' + mainIp() + ' nicht – wird neu erzeugt.'); break; }
      return { cert: fs.readFileSync(c), key: fs.readFileSync(k), from: c };
    }
  }
  /* neu erzeugen mit openssl */
  const ips = localIps();
  const c = path.join(HERE, 'feldserver-zertifikat.pem'), k = path.join(HERE, 'feldserver-schluessel.pem');
  const san = ips.map(ip => 'IP:' + ip).concat(['DNS:munggi.local', 'DNS:localhost']).join(',');
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', k, '-out', c, '-days', '760', '-subj', '/CN=Munggi Feldserver/O=Munggi-App',
    '-addext', 'subjectAltName=' + san, '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign', '-addext', 'extendedKeyUsage=serverAuth'], { encoding: 'utf8' });
  if (r.status === 0 && fs.existsSync(c)){
    fs.writeFileSync(path.join(HERE, 'feldserver-adressen.txt'), ips.join('\n'));
    console.log(' Neues Zertifikat «Munggi Feldserver» erzeugt (' + san + ')');
    return { cert: fs.readFileSync(c), key: fs.readFileSync(k), from: c };
  }
  console.log(' HINWEIS: kein Zertifikat gefunden und openssl nicht verfügbar (' + ((r.error && r.error.message) || r.stderr || '').toString().trim().slice(0, 120) + ').');
  console.log('          Handys (PWA) können so nicht beitreten. Abhilfe: openssl installieren (z. B. Git für Windows),');
  console.log('          oder --cert-dir auf den Ordner KOCOA-Daten der Windows-EXE zeigen, oder --cert/--key angeben.');
  return null;
}
const CERT = loadCert();
const CERT_DER = CERT ? (() => { const m = /-----BEGIN CERTIFICATE-----([^-]+)-----END CERTIFICATE-----/.exec(CERT.cert.toString()); return m ? Buffer.from(m[1].replace(/\s+/g, ''), 'base64') : null; })() : null;

/* ---------- statische Dateien (PWA, Anleitung, Zertifikat) ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const WWW = opt.www ? path.resolve(opt.www) : null;
function anleitung(){
  let t;
  try { t = fs.readFileSync(path.join(HERE, 'feldserver-anleitung.html'), 'utf8'); }
  catch (e){ t = '<!DOCTYPE html><meta charset="utf-8"><h1>Munggi Feldserver</h1><p><a href="/munggi-feldserver.cer">Zertifikat laden</a> – danach auf dem Handy installieren und vertrauen; App: https://{{IP}}:{{PORT}}/ – Sitzung: {{IP}}:{{PORT}}</p>'; }
  return t.replace(/\{\{IP\}\}/g, mainIp()).replace(/\{\{PORT\}\}/g, String(PORT));
}
function httpResponse(status, ctype, body, extra){
  const b = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return Buffer.concat([Buffer.from('HTTP/1.1 ' + status + '\r\nContent-Type: ' + ctype + '\r\nContent-Length: ' + b.length + '\r\nConnection: close\r\nCache-Control: no-cache\r\n' + (extra || '') + '\r\n'), b]);
}
/* ---------- T436: Weltkarten (PMTiles) mit Bereichsanfragen ---------- */
const CORS = 'Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Range, If-Match, If-None-Match, X-Munggi-Code\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges, ETag\r\n';
function pmHeader(fd){
  /* PMTiles-Kopf (127 Byte): Kacheltyp, Zoom, Umgrenzung */
  try {
    const b = Buffer.alloc(127); fs.readSync(fd, b, 0, 127, 0); if (b.toString('latin1', 0, 7) !== 'PMTiles') return null;
    const e7 = o => b.readInt32LE(o) / 1e7;
    return { tileType: b[99], minZoom: b[100], maxZoom: b[101], bounds: [e7(102), e7(106), e7(110), e7(114)], center: [e7(119), e7(123), b[118]] };
  } catch (e){ return null; }
}
function weltIndex(){
  const out = [];
  try {
    for (const name of fs.readdirSync(WELT_DIR)){
      if (!/\.pmtiles$/i.test(name)) continue;
      const f = path.join(WELT_DIR, name); const st = fs.statSync(f); if (!st.isFile()) continue;
      let hd = null; try { const fd = fs.openSync(f, 'r'); hd = pmHeader(fd); fs.closeSync(fd); } catch (e){}
      out.push(Object.assign({ file: name, name: name.replace(/\.pmtiles$/i, '').replace(/[_-]+/g, ' '), size: st.size, mtime: st.mtimeMs }, hd || {}));
    }
  } catch (e){}
  return out;
}
function weltServe(sock, method, p, head){
  if (method === 'OPTIONS'){ sock.end(Buffer.from('HTTP/1.1 204 No Content\r\n' + CORS + 'Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Max-Age: 86400\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')); return; }
  if (p === '/welt/index.json' || p === '/welt/' || p === '/welt'){ sock.end(httpResponse('200 OK', 'application/json', JSON.stringify({ welt: true, files: weltIndex() }), CORS)); return; }
  const name = decodeURIComponent(p.slice('/welt/'.length)); const f = path.join(WELT_DIR, name);
  if (!name || name.includes('..') || name.includes('/') || !f.startsWith(WELT_DIR) || !fs.existsSync(f) || !fs.statSync(f).isFile()){ sock.end(httpResponse('404 Not Found', 'text/plain; charset=utf-8', 'Nicht gefunden', CORS)); return; }
  const size = fs.statSync(f).size; const etag = '"' + size.toString(16) + '-' + Math.floor(fs.statSync(f).mtimeMs).toString(16) + '"';
  const rm = /^range:\s*bytes=(\d*)-(\d*)/im.exec(head); let start = 0, end = size - 1, status = '200 OK';
  if (rm && (rm[1] !== '' || rm[2] !== '')){
    if (rm[1] === ''){ start = Math.max(0, size - parseInt(rm[2], 10)); } else { start = parseInt(rm[1], 10); if (rm[2] !== '') end = Math.min(size - 1, parseInt(rm[2], 10)); }
    if (isNaN(start) || start > end || start >= size){ sock.end(Buffer.from('HTTP/1.1 416 Range Not Satisfiable\r\n' + CORS + 'Content-Range: bytes */' + size + '\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')); return; }
    status = '206 Partial Content';
  }
  const len = end - start + 1;
  const hdr = 'HTTP/1.1 ' + status + '\r\nContent-Type: application/octet-stream\r\nContent-Length: ' + len + '\r\nAccept-Ranges: bytes\r\nETag: ' + etag + '\r\nCache-Control: public, max-age=3600\r\nConnection: close\r\n' + CORS + (status[0] === '2' && status[2] === '6' ? 'Content-Range: bytes ' + start + '-' + end + '/' + size + '\r\n' : '') + '\r\n';
  sock.write(hdr);
  if (method === 'HEAD'){ sock.end(); return; }
  const rs = fs.createReadStream(f, { start, end }); rs.on('error', () => { try { sock.destroy(); } catch (e){} }); rs.pipe(sock);
}
/* T563: Drohnenbild – der Abruf beim Umsetzer (WHEP) wird weitergereicht. Die App kann ihn nicht immer selbst machen:
   als Datei geöffnet verwirft der Browser die Antwort (Herkunft «null»), über https darf sie keinen http-Abruf machen.
   Weitergereicht wird nur an die eine Adresse aus --drohne, nur POST und DELETE, nur mit Einsatzcode. */
const DROHNE = (() => { if (!opt.drohne || INTERNET) return null; try { const u = new URL(String(opt.drohne)); return (u.protocol === 'http:' || u.protocol === 'https:') ? u : null; } catch (e){ return null; } })();
const DROHNE_CORS = 'Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type, X-Munggi-Code\r\nAccess-Control-Expose-Headers: Location\r\nAccess-Control-Allow-Methods: POST, DELETE, OPTIONS\r\nAccess-Control-Allow-Private-Network: true\r\n';
function drohneAntwort(sock, status, text){ try { sock.end(httpResponse(status, 'text/plain; charset=utf-8', text, DROHNE_CORS)); } catch (e){} }
function drohneWeiter(sock, dr, body){
  const m = /^\/drohne\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)\/whep(?:\/([A-Za-z0-9-]+))?$/.exec(dr.p);
  if (!m || m[1].split('/').some(x => x === '.' || x === '..')) return drohneAntwort(sock, '404 Not Found', 'Nicht gefunden');
  if (dr.method === 'POST' ? !!m[2] : !m[2]) return drohneAntwort(sock, '405 Method Not Allowed', 'nicht erlaubt');
  const basis = DROHNE.pathname.replace(/\/+$/, '');
  const lib = DROHNE.protocol === 'https:' ? require('https') : require('http');
  const kopf = dr.method === 'POST' ? { 'Content-Type': 'application/sdp', 'Content-Length': body.length } : {};
  const rq = lib.request({ protocol: DROHNE.protocol, hostname: DROHNE.hostname, port: DROHNE.port || (DROHNE.protocol === 'https:' ? 443 : 80), method: dr.method, path: basis + '/' + m[1] + '/whep' + (m[2] ? '/' + m[2] : ''), headers: kopf, timeout: 8000, rejectUnauthorized: false }, rs => {
    const teile = []; let n = 0;
    rs.on('data', c => { n += c.length; if (n <= 262144) teile.push(c); });
    rs.on('end', () => {
      let extra = DROHNE_CORS; const loc = rs.headers.location;
      if (loc){ const id = /\/([A-Za-z0-9-]+)\/?$/.exec(String(loc).split('?')[0]); if (id) extra += 'Location: /drohne/' + m[1] + '/whep/' + id[1] + '\r\n'; }
      try { sock.end(httpResponse(rs.statusCode + ' ' + (rs.statusMessage || ''), rs.headers['content-type'] || 'text/plain; charset=utf-8', Buffer.concat(teile), extra)); } catch (e){}
    });
    rs.on('error', () => drohneAntwort(sock, '502 Bad Gateway', 'Umsetzer nicht erreichbar'));
  });
  rq.on('timeout', () => { try { rq.destroy(new Error('Zeit')); } catch (e){} });
  rq.on('error', () => drohneAntwort(sock, '502 Bad Gateway', 'Umsetzer nicht erreichbar'));
  if (dr.method === 'POST') rq.write(body);
  rq.end();
}
/* Kopf ist gelesen: Zutritt prüfen; bei POST auf den ganzen Inhalt warten (liefert das Wartende zurück oder null) */
function drohneBeginn(sock, method, p, head, rest){
  if (method === 'OPTIONS'){ sock.end(Buffer.from('HTTP/1.1 204 No Content\r\n' + DROHNE_CORS + 'Access-Control-Max-Age: 600\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')); return null; }
  if (!DROHNE){ drohneAntwort(sock, '501 Not Implemented', 'Drohnenbild nicht eingerichtet'); return null; }
  const hm = /^x-munggi-code:\s*(\S+)/im.exec(head); const ip = clientIp(sock, head);
  if (failLocked(ip)){ drohneAntwort(sock, '429 Too Many Requests', 'Gesperrt'); return null; }
  if (!hm || !codeOk(b64urlDec(hm[1]))){ failAdd(ip); drohneAntwort(sock, '403 Forbidden', 'Code fehlt'); return null; }
  if (method !== 'POST' && method !== 'DELETE'){ drohneAntwort(sock, '405 Method Not Allowed', 'nicht erlaubt'); return null; }
  const lm = /^content-length:\s*(\d+)/im.exec(head); const need = method === 'POST' ? (lm ? parseInt(lm[1], 10) : 0) : 0;
  if (method === 'POST' && (!need || need > 60000)){ drohneAntwort(sock, '400 Bad Request', 'Angebot fehlt'); return null; }
  const dr = { method, p, need };
  if (rest.length >= need){ drohneWeiter(sock, dr, rest.slice(0, need)); return null; }
  return dr;
}
/* T537: Kartenpakete zum Abholen – Liste und Dateien mit Bereichsanfragen (Fortsetzen nach Unterbruch) */
const KARTEN_DIR = opt.karten ? path.resolve(opt.karten) : (opt['cert-dir'] ? path.join(opt['cert-dir'], 'karten') : path.join(HERE, 'karten'));
function dateiServe(sock, method, p, head, dir, prefix, erlaubt){
  if (method === 'OPTIONS'){ sock.end(Buffer.from('HTTP/1.1 204 No Content\r\n' + CORS + 'Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Max-Age: 86400\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')); return; }
  const base = prefix.slice(0, -1);
  if (p === base || p === prefix || p === prefix + 'index.json'){
    const out = []; try { for (const name of fs.readdirSync(dir)){ if (!erlaubt.test(name)) continue; const st = fs.statSync(path.join(dir, name)); if (st.isFile()) out.push({ file: name, name: name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), size: st.size, mtime: st.mtimeMs }); } } catch (e){}
    sock.end(httpResponse('200 OK', 'application/json', JSON.stringify({ karten: true, files: out }), CORS)); return;
  }
  let name = ''; try { name = decodeURIComponent(p.slice(prefix.length)); } catch (e){}
  const f = path.join(dir, name);
  if (!name || name.includes('..') || name.includes('/') || name.includes('\\') || !erlaubt.test(name) || !f.startsWith(dir) || !fs.existsSync(f) || !fs.statSync(f).isFile()){ sock.end(httpResponse('404 Not Found', 'text/plain; charset=utf-8', 'Nicht gefunden', CORS)); return; }
  const st = fs.statSync(f); const size = st.size; const etag = '"' + size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
  const rm = /^range:\s*bytes=(\d*)-(\d*)/im.exec(head); let start = 0, end = size - 1, status = '200 OK';
  if (rm && (rm[1] !== '' || rm[2] !== '')){
    if (rm[1] === ''){ start = Math.max(0, size - parseInt(rm[2], 10)); } else { start = parseInt(rm[1], 10); if (rm[2] !== '') end = Math.min(size - 1, parseInt(rm[2], 10)); }
    if (isNaN(start) || start > end || start >= size){ sock.end(Buffer.from('HTTP/1.1 416 Range Not Satisfiable\r\n' + CORS + 'Content-Range: bytes */' + size + '\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')); return; }
    status = '206 Partial Content';
  }
  const len = end - start + 1;
  sock.write('HTTP/1.1 ' + status + '\r\nContent-Type: application/octet-stream\r\nContent-Length: ' + len + '\r\nAccept-Ranges: bytes\r\nETag: ' + etag + '\r\nCache-Control: no-store\r\nConnection: close\r\n' + CORS + (status[0] === '2' && status[2] === '6' ? 'Content-Range: bytes ' + start + '-' + end + '/' + size + '\r\n' : '') + '\r\n');
  if (method === 'HEAD'){ sock.end(); return; }
  const rs = fs.createReadStream(f, { start, end }); rs.on('error', () => { try { sock.destroy(); } catch (e){} }); rs.pipe(sock);
}
function staticResponse(url, helper){
  const p = url.split('?')[0];
  if (INTERNET) return httpResponse('404 Not Found', 'text/plain; charset=utf-8', 'Not found');   /* T536: keine Auskunft über den Server */
  if (p === '/munggi-feldserver.cer' || p === '/munggi-feldserver.crt' || p === '/munggi-feldserver.der')
    return CERT_DER ? httpResponse('200 OK', 'application/x-x509-ca-cert', CERT_DER, '')  /* ohne Content-Disposition: iOS zeigt direkt «Profil laden» */ : httpResponse('404 Not Found', 'text/plain; charset=utf-8', 'Kein Zertifikat (Server läuft ohne TLS)');
  if (p === '/munggi-feldserver.pem') return CERT ? httpResponse('200 OK', 'application/x-pem-file', CERT.cert, 'Content-Disposition: attachment; filename="munggi-feldserver.pem"\r\n') : httpResponse('404 Not Found', 'text/plain', 'kein Zertifikat');
  if (p === '/anleitung' || p === '/anleitung.html') return httpResponse('200 OK', 'text/html; charset=utf-8', anleitung());
  if (p === '/status') return httpResponse('200 OK', 'application/json', JSON.stringify({ feldserver: true, ip: mainIp(), port: PORT, tls: !!CERT, pwa: !!WWW, welt: weltIndex().length }));
  if (helper && p === '/') return httpResponse('200 OK', 'text/html; charset=utf-8', anleitung());
  if (WWW){
    const name = (p === '/' || p === '/index.html') ? 'index.html' : p.replace(/^\/+/, '');
    const f = path.join(WWW, name);
    if (!f.startsWith(WWW) || name.includes('..')) return httpResponse('403 Forbidden', 'text/plain', 'nein');
    if (fs.existsSync(f) && fs.statSync(f).isFile())
      return httpResponse('200 OK', MIME[path.extname(name).toLowerCase()] || 'application/octet-stream', fs.readFileSync(f), name === 'sw.js' ? 'Service-Worker-Allowed: /\r\n' : '');
  }
  if (p === '/') return httpResponse('200 OK', 'text/html; charset=utf-8', anleitung());
  return httpResponse('404 Not Found', 'text/plain; charset=utf-8', 'Nicht gefunden');
}

/* ---------- WebSocket ---------- */
function wsAccept(key){ return crypto.createHash('sha1').update(key + GUID).digest('base64'); }
function sendText(sock, str){
  const payload = Buffer.from(str, 'utf8');
  let header;
  if (payload.length < 126){ header = Buffer.from([0x81, payload.length]); }
  else if (payload.length < 65536){ header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
  try { sock.write(Buffer.concat([header, payload])); } catch (e) {}
}
/* T322: Grenzen – Rahmen 24 MB, Sendepuffer je Teilnehmer 48 MB (langsames Handy bremst nicht alle), 60 Nachrichten/s je Verbindung,
   Verbindungen ohne Upgrade nach 15 s schliessen */
const MAX_FRAME = 24 * 1024 * 1024, MAX_BUFFERED = 48 * 1024 * 1024, MAX_RATE = 60, UPGRADE_TIMEOUT = 15000;
function sendTo(c, str){
  if (c.writableLength > MAX_BUFFERED){ console.log(new Date().toISOString(), '! Sendepuffer voll – Teilnehmer getrennt'); try { c.destroy(); } catch (e) {} return; }
  sendText(c, str);
}
function broadcast(from, str){ const set = (from && from.room) ? from.room.clients : clients; for (const c of set) if (c !== from) sendTo(c, str); }
/* T322 (Audit Befund 3): Nachrichten mit Empfänger («to») nur an diesen zustellen – Schnappschüsse gehen nicht mehr an alle.
   Der Actor einer Verbindung wird aus dem ersten Feld «actor»/«from» (Klartext oder Hüllen-Kopf) gelernt. */
const actorRe = /"(?:actor|from)"\s*:\s*"([a-z0-9_-]{1,32})"/, toRe = /"to"\s*:\s*"([a-z0-9_-]{1,32})"/;
const typeRe = /"t"\s*:\s*"([a-z_]{1,16})"/;
/* T474: verschlüsselte Hülle {"e":1,"ct":…,"k":"snap|snap_req|p","tr":n,"same":1,"to":…,"from":…,"iv":…,"d":…} – nur die Art ist sichtbar */
const encRe = /^\{"e"\s*:\s*1\b/, kindRe = /"k"\s*:\s*"([a-z_]{1,10})"/, trRe = /"tr"\s*:\s*(\d+)/, sameRe = /"same"\s*:\s*1\b/;
function route(from, msg){
  const head = msg.length > 400 ? msg.slice(0, 400) : msg;
  let neu = false; if (!from.actor){ const am = actorRe.exec(head); if (am){ from.actor = am[1]; neu = true; } }
  /* T576: die Kennung gehört zur Verbindung – eine Nachricht, die oben eine andere Kennung nennt, wird verworfen.
     Geprüft wird das oberste Feld (Klartext: actor, Hülle: from); kleine Nachrichten zerlegt, grosse am Anfang. */
  else {
    let fremd = null;
    if (encRe.test(head)){ const fm = /"from"\s*:\s*"([^"]{0,64})"/.exec(head); if (fm && fm[1] !== from.actor) fremd = fm[1]; }
    else if (msg.length <= 65536){ let o = null; try { o = JSON.parse(msg); } catch (e) {} if (o && typeof o === 'object' && typeof o.actor === 'string' && o.actor !== from.actor) fremd = o.actor; }
    else { const am = actorRe.exec(head); if (am && am[1] !== from.actor) fremd = am[1]; }
    if (fremd !== null){ from.fremdN = (from.fremdN || 0) + 1; if (from.fremdN === 1){ console.log(new Date().toISOString(), '! Nachricht unter fremder Kennung verworfen'); sendText(from, JSON.stringify({ t: 'relay_err', code: 'actor', msg: 'Nachricht unter fremder Kennung verworfen' })); } return; }
  }
  const r = from.room; const tyM = typeRe.exec(head); let ty = tyM ? tyM[1] : ''; let enc = false;
  if (!ty && encRe.test(head)){ enc = true; const km = kindRe.exec(head); ty = km ? (km[1] === 'p' ? 'peer' : km[1]) : 'enc'; }
  /* T432: Raum-Gedächtnis und Leitung */
  if (r){
    if (ty === 'relay_ctl'){ let m = null; try { m = JSON.parse(msg); } catch (e) {} if (m) relayCtl(from, m); return; }
    if (ty === 'snap'){
      const toRelay = /"to"\s*:\s*"relay"/.test(head);
      if (sameRe.test(head)){ if (r.snap) r.dirty = false; if (toRelay) return; }   /* T474: «unverändert» – der gemerkte Stand gilt weiter */
      else if (enc){ if (msg.length < MAX_FRAME){ snapStoreEnc(r, msg); if (toRelay) return; } }
      else {
        let m = null; try { m = JSON.parse(msg); } catch (e) {}
        if (m && (m.gz || m.state)){ snapStore(r, m); if (m.to === 'relay') return; }   /* an den Server adressiert: nur merken */
      }
    } else if (ty === 'snap_req'){
      /* leerer Raum: gespeicherten Stand liefern; sonst erst, wenn der Beitretende dreimal vergeblich gefragt hat (tries ≥ 3) */
      const trM = (enc ? trRe : /"tries"\s*:\s*(\d+)/).exec(head); const tries = trM ? parseInt(trM[1], 10) : 0;
      if (r.snap && (r.clients.size <= 1 || tries >= 3)){ const out = snapServe(r, from.actor || ''); if (out){ sendTo(from, out); if (r.clients.size <= 1) return; } }
    } else if (ty === 'pos'){ holdPos(r, from.actor, msg); }                                   /* T536: letzte Position je Gerät */
    else if (ty === 'm' || (ty === 'chat' && !toRe.test(head))){ holdMsg(r, msg); r.dirty = true; }   /* T536: Nachrichten an alle, 24 h */
    else if (ty && !/^(hello|peer|bye|pong|ping)$/.test(ty)) r.dirty = true;
    if (neu) holdServe(r, from);   /* T536: das Gerät hat sich gemeldet → Vorgehaltenes zustellen (vor der Weitergabe seiner eigenen Nachricht an andere) */
  }
  const tm = toRe.exec(head);
  if (tm){
    let hit = 0;
    const set = r ? r.clients : clients;
    for (const c of set) if (c !== from && c.actor === tm[1]){ sendTo(c, msg); hit++; }
    if (hit) return;                    /* Empfänger bekannt → nur dorthin */
    if (tm[1] === 'relay') return;
  }
  broadcast(from, msg);
}

/* Eine (Klartext- oder TLS-)Verbindung bedienen: HTTP-Kopf lesen, dann WebSocket oder statische Antwort */
function handleStream(sock, helper){
  let buf = Buffer.alloc(0);
  let upgraded = false;
  let fragments = [];
  let fragBytes = 0;
  let drohne = null, fertig = false;   /* T563 */
  const upgradeTimer = setTimeout(() => { if (!upgraded){ try { sock.destroy(); } catch (e) {} } }, UPGRADE_TIMEOUT);
  sock.on('data', chunk => {
    if (!upgraded && buf.length + chunk.length > 65536){ sock.destroy(); return; }
    buf = Buffer.concat([buf, chunk]);
    if (buf.length > MAX_FRAME + 65536){ sock.destroy(); return; }
    if (drohne){ if (buf.length >= drohne.need){ const d = drohne; drohne = null; drohneWeiter(sock, d, buf.slice(0, d.need)); buf = Buffer.alloc(0); } return; }   /* T563: Inhalt des Abrufs vollständig? */
    if (fertig) return;
    if (!upgraded){
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1){ if (buf.length > 16384) sock.destroy(); return; }
      const head = buf.slice(0, idx).toString('utf8');
      buf = buf.slice(idx + 4);
      const lineM = /^(\S+)\s+(\S+)/.exec(head);
      const method = lineM ? lineM[1] : '', url = lineM ? lineM[2] : '/';
      const isWs = /^upgrade:\s*websocket/im.test(head);
      if (!isWs){
        const p0 = url.split('?')[0];
        if (p0 === '/welt' || p0.startsWith('/welt/') || p0 === '/karten' || p0.startsWith('/karten/')){   /* T436 · T537 */
          clearTimeout(upgradeTimer);
          const istKarten = p0 === '/karten' || p0.startsWith('/karten/');
          if ((INTERNET || istKarten) && method !== 'OPTIONS'){   /* T536: nur mit Einsatzcode (Kopf «X-Munggi-Code», base64url) · T576: Kartenpakete immer */
            const ip = clientIp(sock, head); const hm = /^x-munggi-code:\s*(\S+)/im.exec(head);
            if (failLocked(ip)){ sock.end(httpResponse('429 Too Many Requests', 'text/plain; charset=utf-8', 'Gesperrt', CORS)); return; }
            if (!hm || !codeOk(b64urlDec(hm[1]))){ failAdd(ip); sock.end(httpResponse('403 Forbidden', 'text/plain; charset=utf-8', 'Code fehlt', CORS)); return; }
          }
          if (istKarten) dateiServe(sock, method, p0, head, KARTEN_DIR, '/karten/', /\.(kocoamap|pmtiles|mbtiles|tiff?|kmz)$/i); else weltServe(sock, method, p0, head);
          return;
        }
        if (!helper && p0.startsWith('/drohne/')){ clearTimeout(upgradeTimer); drohne = drohneBeginn(sock, method, p0, head, buf); if (!drohne) fertig = true; else setTimeout(() => { if (drohne){ drohne = null; fertig = true; drohneAntwort(sock, '408 Request Timeout', 'Angebot unvollständig'); } }, 8000); return; }   /* T563 */
        if (method !== 'GET' && method !== 'HEAD'){ sock.end(httpResponse('405 Method Not Allowed', 'text/plain', 'nur GET')); return; }
        sock.end(staticResponse(url, helper)); return;
      }
      if (helper){ sock.end(httpResponse('403 Forbidden', 'text/plain', 'Sitzung nur auf dem Hauptport')); return; }
      const keyM = /sec-websocket-key:\s*(.+)/i.exec(head);
      const codeM = /[?&]code=([^&\s]*)/.exec(url);
      /* T536: Einsatzcode im Kopf der Verbindung – «Sec-WebSocket-Protocol: munggi, c.<Code>, l.<Leitungs-Code>» (base64url) */
      const ip = clientIp(sock, head); const protM = /^sec-websocket-protocol:\s*(.+)$/im.exec(head); const prot = protM ? protM[1].split(',').map(x => x.trim()) : [];
      const subOk = prot.includes('munggi'); const subC = prot.find(x => x.startsWith('c.')), subL = prot.find(x => x.startsWith('l.'));
      if (failLocked(ip)){ sock.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\nGesperrt'); return; }
      if (INTERNET && keyM && (codeM || !subOk || !subC)){ failAdd(ip); sock.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\nCode nur im Kopf der Verbindung'); return; }
      let code = '';
      /* T322 (Audit Befund 3): fehlerhafte Kodierung (z. B. «%») warf eine Ausnahme und beendete den ganzen Prozess */
      try { code = (subOk && subC) ? b64urlDec(subC.slice(2)) : (codeM ? decodeURIComponent(codeM[1]) : ''); } catch (e){ sock.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\nUngültiger Code'); return; }
      const room = keyM && code ? (rooms.get(code) || (OPEN && codeLang(code) ? roomGet(code, true) : null)) : null;   /* T432: Raum = Einsatzcode */
      if (!keyM || !room){
        if (keyM) failAdd(ip);
        sock.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n' + (keyM ? (rooms.size > 1 || OPEN ? 'Raum nicht freigegeben' : 'Falscher Einsatzcode') : 'Kein WebSocket'));
        return;
      }
      let lead = ''; try { const lm = /[?&]lead=([^&\s]*)/.exec(url); lead = (subOk && subL) ? b64urlDec(subL.slice(2)) : (lm && !INTERNET ? decodeURIComponent(lm[1]) : ''); } catch (e) {}
      sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + wsAccept(keyM[1].trim()) + '\r\n' + (subOk ? 'Sec-WebSocket-Protocol: munggi\r\n' : '') + '\r\n');
      upgraded = true; clearTimeout(upgradeTimer);
      try { sock.setKeepAlive(true, 30000); } catch (e) {}   /* T310: tote Mobilfunk-Verbindungen erkennen */
      clients.add(sock); sock.room = room; room.clients.add(sock); sock.lead = !!(LEAD && lead === LEAD);
      console.log(new Date().toISOString(), '+ Teilnehmer verbunden' + (sock.encrypted ? ' (wss)' : ' (ws)') + ' · Raum ' + raumName(room) + ' (' + room.clients.size + ' im Raum, ' + clients.size + ' gesamt)' + (sock.lead ? ' · Leitung' : ''));
      sendText(sock, JSON.stringify({ t: 'relay', v: 4, hold: 1, drohne: DROHNE ? 1 : 0, enc: INTERNET ? 1 : 0, room: room.code, name: room.name, n: room.clients.size, hasSnap: !!room.snap, snapAt: room.snapAt, allow: { d2t: room.d2t, t2d: room.t2d }, lead: sock.lead, open: OPEN, rooms: rooms.size }));
      if (sock.lead) sendText(sock, roomsMsg());
    }
    for (;;){
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0;
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126){ if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127){ if (buf.length < 10) return; const big = buf.readBigUInt64BE(2); if (big > BigInt(MAX_FRAME)){ console.log(new Date().toISOString(), '! Rahmen zu gross (' + big + ' Bytes) – Verbindung getrennt'); sock.destroy(); return; } len = Number(big); off = 10; }
      if (len > MAX_FRAME){ sock.destroy(); return; }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      const mask = masked ? buf.slice(off, off + 4) : null;
      let payload = buf.slice(off + maskLen, off + maskLen + len);
      if (mask){ payload = Buffer.from(payload); for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]; }
      buf = buf.slice(off + maskLen + len);
      if (opcode === 0x8){ sock.end(); return; }
      if (opcode === 0x9){ const h = Buffer.from([0x8a, Math.min(payload.length, 125)]); try { sock.write(Buffer.concat([h, payload.slice(0, 125)])); } catch (e) {} continue; }
      if (opcode === 0xa) continue;
      if (opcode === 0x1 || opcode === 0x0){
        fragments.push(payload); fragBytes += payload.length;
        if (fragBytes > MAX_FRAME){ sock.destroy(); return; }
        if (fin){
          const msg = Buffer.concat(fragments).toString('utf8'); fragments = []; fragBytes = 0;
          /* T310: Klartext-Ping der App (Mobilfunk-Wächter) nur dem Absender mit Pong beantworten – nicht verteilen */
          if (msg.length < 200 && /"t"\s*:\s*"ping"/.test(msg)){ sendText(sock, '{"t":"pong"}'); continue; }
          /* T322: Rate je Verbindung */
          const nowS = Date.now() / 1000 | 0; if (sock.rateSec !== nowS){ sock.rateSec = nowS; sock.rateN = 0; }
          if (++sock.rateN > MAX_RATE){ if (sock.rateN === MAX_RATE + 1) console.log(new Date().toISOString(), '! Zu viele Nachrichten – gedrosselt'); continue; }
          /* T536: im Internet-Betrieb nur verschlüsselte Hüllen (Passphrase Pflicht); die Raumverwaltung der Leitung bleibt Klartext */
          if (INTERNET && !encRe.test(msg.length > 12 ? msg.slice(0, 12) : msg) && !(sock.lead && /^\{\s*"t"\s*:\s*"relay_ctl"/.test(msg))){
            if (!sock.klarGemeldet){ sock.klarGemeldet = true; sendText(sock, JSON.stringify({ t: 'relay_err', code: 'enc', msg: 'Dieser Server nimmt nur verschlüsselte Sitzungen an – Passphrase setzen' })); }
            continue;
          }
          route(sock, msg);
        }
      }
    }
  });
  const drop = () => { clearTimeout(upgradeTimer); if (clients.delete(sock)){ if (sock.room){ const r = sock.room; r.clients.delete(sock); if (r.snap) roomPersist(r, true);
      /* T474: geht ein Teilnehmer und der Stand ist nicht aktuell, gleich nachfragen (statt bis zu SNAP_SEC zu warten) */
      if (r.clients.size && r.dirty && Date.now() - r.lastAsk > Math.min(20000, SNAP_SEC * 1000)) snapAsk(r); } console.log(new Date().toISOString(), '- Teilnehmer getrennt (' + clients.size + ' aktiv)'); } };
  sock.on('close', drop);
  sock.on('error', drop);
}

/* ---------- Hauptport: erstes Byte entscheidet zwischen TLS und Klartext ---------- */
const tlsServer = CERT ? tls.createServer({ cert: CERT.cert, key: CERT.key }, s => handleStream(s, false)) : null;
if (tlsServer) tlsServer.on('tlsClientError', e => { if (process.env.MUNGGI_DEBUG) console.log('TLS-Fehler:', e.message); });
const server = net.createServer(sock => {
  sock.setNoDelay(true);
  sock.once('data', first => {
    sock.pause(); sock.unshift(first);
    if (first[0] === 0x16 && tlsServer) tlsServer.emit('connection', sock);
    else handleStream(sock, false);
    process.nextTick(() => sock.resume());
  });
  sock.on('error', () => {});
});
const helperServer = net.createServer(sock => { sock.on('error', () => {}); handleStream(sock, true); });

server.listen(PORT, INTERNET ? '127.0.0.1' : '0.0.0.0', () => {   /* T536: im Internet-Betrieb nur für den Proxy auf demselben Rechner */
  console.log('==============================================');
  console.log(' Munggi Feldserver läuft');
  console.log(' Port:        ' + PORT + (CERT ? '  (ws:// und wss:// – Zertifikat: ' + CERT.from + ')' : '  (nur ws://, ohne TLS)'));
  console.log(' Einsatzcode: ' + (INTERNET ? '(gesetzt – wird nicht angezeigt)' : CODE + (CODE_GEWUERFELT ? '   (gewürfelt – eigenen Code als 2. Argument, mit --code oder MUNGGI_CODE setzen)' : '')) + (KURZ ? '   ⚠ --kurz: kurze Codes zugelassen (nur Übung)' : ''));
  if (rooms.size > 1 || OPEN) console.log(' Räume:       ' + (INTERNET ? rooms.size + ' Räume' : Array.from(rooms.keys()).join(', ')) + (OPEN ? '  (+ neue Codes eröffnen Räume)' : '') + (LEAD ? '  · Leitungs-Code gesetzt' : '  · kein Leitungs-Code (--lead)'));
  console.log(' Gedächtnis:  ' + DATA_DIR + '  (Schnappschuss alle ' + SNAP_SEC + ' s; letzte Position je Gerät, Nachrichten 24 h; ' + (HALTEN ? 'Ablauf nach ' + HALTEN + ' Tagen' : 'kein Ablauf') + ')');
  if (INTERNET && CODE === 'MUNGGI'){ console.log(' ABBRUCH: Internet-Betrieb mit dem Standardcode ist nicht erlaubt – eigenen Einsatzcode setzen (2. Argument, --code oder MUNGGI_CODE).'); process.exit(2); }
  if (INTERNET) console.log(' Internet:    Code nur im Kopf der Verbindung · Sperre nach ' + FAIL_MAX + ' Fehlversuchen · nur verschlüsselte Sitzungen · /welt/ und /karten/ nur mit Code');
  else console.log(' Schutz:      Sperre nach ' + FAIL_MAX + ' Fehlversuchen je Adresse (' + Math.round(FAIL_LOCK / 60000) + ' min) · /karten/ nur mit Code');
  if (opt.drohne) console.log(DROHNE ? ' Drohnenbild: /drohne/<Name>/whep → ' + DROHNE.origin + DROHNE.pathname.replace(/\/+$/, '') + '  (nur mit Einsatzcode)' : ' Drohnenbild: nicht eingerichtet (' + (INTERNET ? 'nicht im Betrieb --internet' : 'Adresse ungültig: ' + opt.drohne) + ')');
  try { console.log(' Kartenpakete: ' + KARTEN_DIR + '  (/karten/index.json)'); } catch (e){}
  try { const n = weltIndex().length; console.log(' Weltkarten:  ' + WELT_DIR + '  (' + n + ' Datei' + (n === 1 ? '' : 'en') + ' · /welt/index.json)'); } catch (e){}
  console.log(' Teilnehmer verbinden sich mit  ' + mainIp() + ':' + PORT);
  if (CERT) console.log(' Handys: Zertifikat + Anleitung unter  http://' + mainIp() + ':' + HELPER_PORT + '/');
  if (WWW) console.log(' PWA:    https://' + mainIp() + ':' + PORT + '/  (aus ' + WWW + ')');
  console.log(' Beenden mit Ctrl+C');
  console.log('==============================================');
});
helperServer.on('error', e => console.log(' Hilfsport ' + HELPER_PORT + ' nicht verfügbar (' + e.code + ') – Zertifikat dann über https://' + mainIp() + ':' + PORT + '/munggi-feldserver.cer'));
if (!INTERNET) helperServer.listen(HELPER_PORT, '0.0.0.0');   /* T536: im Internet-Betrieb kein Hilfsport */
