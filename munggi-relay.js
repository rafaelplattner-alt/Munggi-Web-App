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
   Ohne Einsatzcode würfelt der Server einen (16 Zeichen in Vierergruppen) und zeigt ihn beim Start an.
   Statt des Codes kann ein Raum-Schlüssel stehen (v5.…, aus «--ableiten <Code>»): der Server kennt dann den Code nicht.
   Optionen:
     --www <Ordner>        PWA-Dateien (index.html, sw.js, manifest, Icons) über https ausliefern
     --cert <pem> --key <pem>   eigenes Zertifikat/Schlüssel (sonst: feldserver-zertifikat.pem
                           und feldserver-schluessel.pem neben diesem Skript; fehlen sie, werden
                           sie mit openssl erzeugt – oder aus --cert-dir gelesen, z. B. dem
                           Ordner KOCOA-Daten neben der Windows-EXE)
     --cert-dir <Ordner>   Ordner mit feldserver-zertifikat.pem / feldserver-schluessel.pem
     --no-tls              nur Klartext (wie vor T246)
     --kurz                Einsatz- und Leitungs-Codes unter 12 Zeichen zulassen (nur Übung und Tests; nicht mit --internet)
     --ableiten <Code>     T578: gibt den Raum-Schlüssel (v5.…) zu einem Einsatzcode aus und endet. Mit dem Schlüssel statt des
                           Codes gestartet, kann der Server Geräte anmelden, den Inhalt der Sitzung aber nicht lesen.
     --zert-alt            T578: Zertifikat in der früheren Form erzeugen (ohne Beschränkung auf die eigenen Adressen, 760 Tage)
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
                           strengere Sperre nach Fehlversuchen je Adresse, /welt/ und /karten/ nur mit Anmeldung,
                           keine Auskunft über den Server (/status, Startseite, Hilfsport)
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
   T578 (Befund Sicherheit, Etappe 5, Entscheid E3): ein Code, mindestens 12 Zeichen. Der Code geht nie über das Netz:
     Hauptschlüssel  M  = PBKDF2-HMAC-SHA256(Code, «munggi-sitzung-v2», 600 000 Runden, 32 Byte)
     Raum-Kennung    R  = hex(HMAC(M, «raum»)) – erste 24 Stellen (öffentlich, steht in der Adresse: ?r=…)
     Anmelde-Schlüssel A = HMAC(M, «anmeldung»)   (kennen Server und Geräte)
     Kennwert        CT = hex(HMAC(M, «kennwert»)) – erste 8 Stellen (aussen in jeder Hülle)
     Inhalts-Schlüssel   = HMAC(M, «inhalt»), mit Passphrase darüber nochmals PBKDF2 – den rechnet der Server nie aus.
   Anmeldung: nach dem Aufbau fragt der Server {"t":"relay_frage","n":<Zufallswert>}, das Gerät antwortet
     {"t":"relay_antwort","actor":…,"h":hex(HMAC(A, «ws|»+n+«|»+actor)),"l":hex(HMAC(LA, «leitung|»+n))}. Erst danach wird
     zugestellt. Die Kennung (actor) ist damit an die Verbindung gebunden. Mithören reicht nicht zum späteren Beitreten.
   Zugestellt werden nur noch verschlüsselte Hüllen {"e":1,…}; Klartext-Sitzungen gibt es nicht mehr (hart getrennt:
     App-Stände vor T578 kommen nicht mehr herein).
   Abrufe (/karten, /drohne, im Internet /welt): Kopf «X-Munggi-Auth: v5.<R>.<Zeit ms>.<hex(HMAC(A, «http|»+Zeit+«|»+Methode+«|»+Pfad))>»,
     gültig ±120 s; bei falscher Uhr antwortet der Server mit seiner Zeit im Kopf «X-Munggi-Zeit».
   Leitung: LM = PBKDF2(Leitungs-Code, «munggi-leitung-v2», …), LA = HMAC(LM, «anmeldung»), LK = HMAC(LM, «steuerung»).
     Neue Räume legt die Leitung mit Kennung und Anmelde-Schlüssel an – dieser mit HMAC(LK, «a|»+n+«|»+R) überdeckt.
   Raum-Dateien: r<R>.snap.json, ohne Code im Namen und im Inhalt.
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
  if (a.startsWith('--')){ const k = a.slice(2); if (k === 'no-tls'){ opt.noTls = true; } else if (k === 'kurz'){ opt.kurz = true; } else if (k === 'zert-alt'){ opt.zertAlt = true; } else if (k === 'open'){ opt.open = true; } else if (k === 'internet'){ opt.internet = true; opt.noTls = true; } else { opt[k] = argv[++i]; } }
  else pos.push(a);
}
const PORT = parseInt(pos[0], 10) || 8765;
/* T576: kein Vorgabe-Code – fehlt er, würfelt der Server einen und zeigt ihn beim Start an */
function zufallsCode(){ const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const b = crypto.randomBytes(16); let s = ''; for (let i = 0; i < 16; i++) s += (i && i % 4 === 0 ? '-' : '') + A[b[i] % A.length]; return s; }   /* T578: 16 Zeichen in Vierergruppen (80 Bit) */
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
const CODE_MIN = 12; const KURZ = !INTERNET && (!!opt.kurz || process.env.MUNGGI_KURZ === '1');
function codeLang(c){ return KURZ || SCHL_RE.test(String(c || '')) || String(c || '').length >= CODE_MIN; }
/* ---------- T578: Schlüssel aus dem Code ---------- */
const KDF_N = 600000, SCHL_RE = /^v5\.([0-9a-f]{24})\.([0-9a-f]{64})\.([0-9a-f]{8})$/;
function hmac(key, s){ return crypto.createHmac('sha256', key).update(s, 'utf8').digest(); }
function gleich(a, b){ try { const x = Buffer.from(String(a), 'utf8'), y = Buffer.from(String(b), 'utf8'); return x.length === y.length && crypto.timingSafeEqual(x, y); } catch (e){ return false; } }
/* Raum aus Code oder aus Raum-Schlüssel (v5.<R>.<A>.<CT>): { r, a, ct } */
function ableiten(spec){
  const m = SCHL_RE.exec(String(spec || '')); if (m) return { r: m[1], a: Buffer.from(m[2], 'hex'), ct: m[3] };
  const M = crypto.pbkdf2Sync(Buffer.from(String(spec), 'utf8'), Buffer.from('munggi-sitzung-v2', 'utf8'), KDF_N, 32, 'sha256');
  return { r: hmac(M, 'raum').toString('hex').slice(0, 24), a: hmac(M, 'anmeldung'), ct: hmac(M, 'kennwert').toString('hex').slice(0, 8) };
}
function ableitenLeitung(code){ const M = crypto.pbkdf2Sync(Buffer.from(String(code), 'utf8'), Buffer.from('munggi-leitung-v2', 'utf8'), KDF_N, 32, 'sha256'); return { la: hmac(M, 'anmeldung'), lk: hmac(M, 'steuerung') }; }
if (opt.ableiten !== undefined){
  const c = String(opt.ableiten || '').trim();
  if (!c || (!opt.kurz && c.length < CODE_MIN)){ console.log(' ABBRUCH: --ableiten braucht einen Einsatzcode mit mindestens ' + CODE_MIN + ' Zeichen.'); process.exit(2); }
  const k = ableiten(c); console.log('v5.' + k.r + '.' + k.a.toString('hex') + '.' + k.ct); process.exit(0);
}
/* T536: Sperre nach Fehlversuchen je Adresse. Internet-Betrieb: 8 falsche Codes in 10 min → 15 min gesperrt.
   T576: auch im eigenen Netz, dort milder (10 in 1 min → 2 min) – ein Tippfehler mit Wiederholungen der App sperrt nicht lange aus,
   Durchprobieren bleibt aussichtslos (höchstens 10 Versuche je 2 min und Adresse). */
const FAIL_MAX = INTERNET ? 8 : 10, FAIL_WIN = INTERNET ? 10 * 60000 : 60000, FAIL_LOCK = INTERNET ? 15 * 60000 : 2 * 60000; const fails = new Map();
function failGet(ip){ const f = fails.get(ip); if (!f) return null; const now = Date.now(); if (f.until && now < f.until) return f; if (now - f.first > FAIL_WIN && !(f.until && now < f.until)){ fails.delete(ip); return null; } return f; }
function failLocked(ip){ const f = failGet(ip); return !!(f && f.until && Date.now() < f.until); }
function failAdd(ip){ let f = failGet(ip); if (!f){ f = { n: 0, first: Date.now(), until: 0 }; fails.set(ip, f); } f.n++; if (f.n >= FAIL_MAX && !f.until){ f.until = Date.now() + FAIL_LOCK; console.log(new Date().toISOString(), '! Adresse nach ' + f.n + ' Fehlversuchen für ' + Math.round(FAIL_LOCK / 60000) + ' min gesperrt'); } if (fails.size > 5000){ const k = fails.keys().next().value; fails.delete(k); } }
function clientIp(sock, head){ let ip = String(sock.remoteAddress || ''); if (INTERNET && /^(::ffff:)?127\.|^::1$/.test(ip)){ const m = /^x-forwarded-for:\s*(.+)$/im.exec(head || ''); if (m){ const l = m[1].split(',').map(x => x.trim()).filter(Boolean); if (l.length) ip = l[l.length - 1]; } } return ip.slice(0, 64); }
/* T578: Abrufe weisen sich mit «X-Munggi-Auth: v5.<R oder L>.<Zeit ms>.<HMAC>» aus. Rückgabe 'ok', 'zeit' (Uhr des Geräts geht falsch) oder 'nein'. */
const AUTH_FENSTER = 120000;
function httpAuth(head, method, pfad){
  const hm = /^x-munggi-auth:\s*v5\.([0-9a-f]{24}|L)\.(\d{10,16})\.([0-9a-f]{64})\s*$/im.exec(head); if (!hm) return 'nein';
  const key = hm[1] === 'L' ? (LEADK ? LEADK.la : null) : (rooms.get(hm[1]) || {}).a; if (!key) return 'nein';
  if (!gleich(hmac(key, 'http|' + hm[2] + '|' + method + '|' + pfad).toString('hex'), hm[3])) return 'nein';
  return Math.abs(Date.now() - parseInt(hm[2], 10)) <= AUTH_FENSTER ? 'ok' : 'zeit';
}

/* ---------- T432: Räume ---------- */
const rooms = new Map();                       /* T578: Raum-Kennung R -> { r, a, ct, name, clients:Set, snap, snapAt, dirty, d2t, t2d, lastAsk, lastWrite } */
let OPEN = !!opt.open;
const LEAD = (opt.lead || process.env.MUNGGI_LEAD || '').trim();
let LEADK = null;   /* T578: { la, lk } – in roomsInit abgeleitet */
const SNAP_SEC = Math.max(2, parseInt(opt.snapsec, 10) || 120);
const DATA_DIR = opt.data ? path.resolve(opt.data) : (opt['cert-dir'] ? path.join(opt['cert-dir'], 'sitzungen') : path.join(HERE, 'sitzungen'));
const WELT_DIR = opt.welt ? path.resolve(opt.welt) : (opt['cert-dir'] ? path.join(opt['cert-dir'], 'welt') : path.join(HERE, 'welt'));   /* T436 */
/* T578: der Dateiname ist die Raum-Kennung; die Datei nennt den Code weder im Namen noch im Inhalt. Dateien früherer Stände
   (anderer Name, Klartext) werden nicht mehr gelesen und laufen mit --halten ab. */
function roomFile(r){ return path.join(DATA_DIR, 'r' + String(r) + '.snap.json'); }
function roomWeg(r){ try { fs.unlinkSync(roomFile(r)); } catch (e) {} }
function raumName(r){ return '«' + (r.name ? r.name + ' · ' : '') + '#' + String(r.r).slice(0, 6) + '»'; }   /* fürs Protokoll: nie der Code */
function roomGet(k, create, name){
  let r = rooms.get(k.r);
  if (!r && create){
    r = { r: k.r, a: k.a, ct: k.ct, name: name || '', clients: new Set(), snap: null, snapAt: 0, dirty: false, d2t: false, t2d: true, lastAsk: Date.now(), lastWrite: 0, pos: new Map(), msgs: [], holdDirty: false };   /* erste Gedächtnis-Anfrage erst nach SNAP_SEC */
    try { const rf = roomFile(k.r); if (fs.existsSync(rf)){ const j = JSON.parse(fs.readFileSync(rf, 'utf8')); if (!j || j.v !== 5 || j.r !== k.r) throw new Error('fremde Datei');
        if (typeof j.snap === 'string' && /^\{"e":1,/.test(j.snap)){ r.snap = j.snap; r.snapAt = j.snapAt || 0; } if (j.name && !r.name) r.name = j.name; if (typeof j.d2t === 'boolean') r.d2t = j.d2t; if (typeof j.t2d === 'boolean') r.t2d = j.t2d;
        if (Array.isArray(j.pos)) j.pos.slice(0, HOLD_POS_MAX).forEach(x => { if (x && typeof x.a === 'string' && typeof x.m === 'string') r.pos.set(x.a, { m: x.m, at: +x.at || 0 }); });
        if (Array.isArray(j.msgs)) r.msgs = j.msgs.filter(x => x && typeof x.m === 'string').slice(-HOLD_MSG_MAX).map(x => ({ m: x.m, at: +x.at || 0 })); } } catch (e) {}
    rooms.set(k.r, r);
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
function holdMark(m, at){ const ra = Math.max(0, Date.now() - at); return /^\{"e":1,/.test(m) ? '{"e":1,"rs":1,"ra":' + ra + ',' + m.slice(7) : null; }
function holdServe(r, sock){
  holdPrune(r); let n = 0;
  for (const [a, x] of r.pos){ if (a === sock.actor) continue; const out = holdMark(x.m, x.at); if (out){ sendTo(sock, out); n++; } }
  for (const x of r.msgs){ const out = holdMark(x.m, x.at); if (out){ sendTo(sock, out); n++; } }
  return n;
}
function roomPersist(r, force){
  const now = Date.now(); if (!force && now - r.lastWrite < 30000) return; r.lastWrite = now; r.holdDirty = false; holdPrune(r);
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(roomFile(r.r), JSON.stringify({ v: 5, r: r.r, a: r.a.toString('hex'), ct: r.ct, name: r.name, snapAt: r.snapAt, d2t: r.d2t, t2d: r.t2d, snap: r.snap, pos: Array.from(r.pos, ([a, x]) => ({ a, m: x.m, at: x.at })), msgs: r.msgs })); } catch (e){ console.log(new Date().toISOString(), '! Raum-Datei nicht schreibbar: ' + (e.message || e)); }
}
function roomInfo(r){ return { r: r.r, name: r.name, n: r.clients.size, snapAt: r.snapAt, hasSnap: !!r.snap, d2t: r.d2t, t2d: r.t2d }; }
function roomsMsg(){ return JSON.stringify({ t: 'relay_rooms', open: OPEN, lead: !!LEAD, snapSec: SNAP_SEC, rooms: Array.from(rooms.values()).map(roomInfo) }); }
/* T474: der Server kann den Schnappschuss nicht lesen, bewahrt aber die Hülle auf und reicht sie weiter.
   Die Hülle beginnt mit {"e":1,…; Empfänger und Herkunftsvermerk (rs = vom Server, relayAt) werden vorn eingesetzt, ohne sie zu zerlegen. */
function snapStoreEnc(r, msg){ r.snap = msg.replace(/"to"\s*:\s*"[^"]{0,40}"\s*,/, ''); r.snapAt = Date.now(); r.dirty = false; roomPersist(r, false); }
function snapServe(r, toActor){
  if (!/^\{"e":1,/.test(r.snap || '')) return null;
  return '{"e":1,"to":' + JSON.stringify(String(toActor)) + ',"rs":1,"relayAt":' + r.snapAt + ',' + r.snap.slice(7);
}
function roomClose(r){ for (const c of r.clients){ try { c.end(Buffer.from([0x88, 0])); } catch (e) {} try { c.destroy(); } catch (e) {} } rooms.delete(r.r); roomWeg(r.r); console.log(new Date().toISOString(), '· Raum ' + raumName(r) + ' geschlossen'); }
function roomClear(r){ r.snap = null; r.snapAt = 0; r.dirty = false; r.pos.clear(); r.msgs = []; r.holdDirty = false; roomWeg(r.r); }
/* Leitung: Räume verwalten */
function relayCtl(sock, m){
  if (!sock.lead){ sendText(sock, JSON.stringify({ t: 'relay_err', msg: 'Keine Leitungsrechte' })); return; }
  const op = String(m.op || ''); const rk = /^[0-9a-f]{24}$/.test(String(m.r || '')) ? String(m.r) : '';
  /* T578: neue Räume kommen mit Kennung und Anmelde-Schlüssel (überdeckt mit dem Steuer-Schlüssel der Leitung) – nie mit dem Code */
  if (op === 'add' && rk){
    let r = rooms.get(rk);
    if (!r){
      if (!LEADK || !/^[0-9a-f]{64}$/.test(String(m.am || '')) || !/^[0-9a-f]{8}$/.test(String(m.ct || ''))){ sendText(sock, JSON.stringify({ t: 'relay_err', code: 'raum', msg: 'Raum-Angaben unvollständig' })); return; }
      const maske = hmac(LEADK.lk, 'a|' + sock.nonce + '|' + rk), am = Buffer.from(m.am, 'hex'), a = Buffer.alloc(32); for (let i = 0; i < 32; i++) a[i] = am[i] ^ maske[i];
      r = roomGet({ r: rk, a, ct: String(m.ct) }, true, String(m.name || '').slice(0, 60));
    }
    if (m.name) r.name = String(m.name).slice(0, 60); roomPersist(r, true);
  }
  else if (op === 'close' && rk){ const r = rooms.get(rk); if (r && r !== sock.room) roomClose(r); }
  else if (op === 'clear' && rk){ const r = rooms.get(rk); if (r) roomClear(r); }
  else if (op === 'set' && rk){ const r = rooms.get(rk); if (r){ if (typeof m.d2t === 'boolean') r.d2t = m.d2t; if (typeof m.t2d === 'boolean') r.t2d = m.t2d; if (typeof m.name === 'string') r.name = m.name.slice(0, 60); roomPersist(r, true); } }
  else if (op === 'open'){ OPEN = !!m.open; }
  sendText(sock, roomsMsg());
  for (const c of clients) if (c !== sock && c.lead) sendText(c, roomsMsg());
}
/* Gedächtnis auffrischen: Lage-Inhaber je Raum periodisch um einen Schnappschuss bitten */
function snapAsk(r){ r.lastAsk = Date.now(); const ask = JSON.stringify({ t: 'snap_req', actor: 'relay', any: 1, ct: r.ct }); for (const c of r.clients) sendTo(c, ask); }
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
  if (LEAD) LEADK = ableitenLeitung(LEAD);
  roomGet(ableiten(CODE), true); list.forEach(c => roomGet(ableiten(c), true));
  /* offene Server: Räume aus dem Gedächtnis wieder anlegen (Kennung und Anmelde-Schlüssel stehen in der Datei, der Code nicht) */
  if (OPEN){ try { fs.readdirSync(DATA_DIR).forEach(f => { if (!/\.snap\.json$/.test(f)) return; try { const j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); if (j && j.v === 5 && /^[0-9a-f]{24}$/.test(j.r || '') && /^[0-9a-f]{64}$/.test(j.a || '') && /^[0-9a-f]{8}$/.test(j.ct || '')) roomGet({ r: j.r, a: Buffer.from(j.a, 'hex'), ct: j.ct }, true, j.name || ''); } catch (e) {} }); } catch (e) {} }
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
  /* T578: das Zertifikat wird auf dem Telefon als Vertrauensanker abgelegt. Damit sich mit seinem Schlüssel nichts für fremde
     Adressen ausstellen lässt: keine Unter-Zertifizierungsstellen (pathlen 0), nur private Adressbereiche und die eigenen Namen
     (nameConstraints), kürzere Laufzeit. --zert-alt erzeugt die frühere Form (falls ein Telefon die neue nicht annimmt). */
  const privat = ['10.0.0.0/255.0.0.0', '172.16.0.0/255.240.0.0', '192.168.0.0/255.255.0.0', '169.254.0.0/255.255.0.0', '127.0.0.0/255.0.0.0'];
  const inPrivat = ip => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  const nc = 'critical,' + privat.map(x => 'permitted;IP:' + x).concat(ips.filter(ip => !inPrivat(ip)).map(ip => 'permitted;IP:' + ip + '/255.255.255.255'), ['permitted;DNS:munggi.local', 'permitted;DNS:localhost']).join(',');
  const alt = !!opt.zertAlt;
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', k, '-out', c, '-days', alt ? '760' : '397', '-subj', '/CN=Munggi Feldserver/O=Munggi-App',
    '-addext', 'subjectAltName=' + san, '-addext', 'basicConstraints=critical,CA:TRUE' + (alt ? '' : ',pathlen:0')].concat(alt ? [] : ['-addext', 'nameConstraints=' + nc],
    ['-addext', 'keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign', '-addext', 'extendedKeyUsage=serverAuth']), { encoding: 'utf8' });
  if (r.status === 0 && fs.existsSync(c)){
    fs.writeFileSync(path.join(HERE, 'feldserver-adressen.txt'), ips.join('\n'));
    console.log(' Neues Zertifikat «Munggi Feldserver» erzeugt (' + san + (alt ? ', frühere Form' : ', beschränkt auf private Adressen, 397 Tage') + ')');
    return { cert: fs.readFileSync(c), key: fs.readFileSync(k), from: c };
  }
  console.log(' HINWEIS: kein Zertifikat gefunden und openssl nicht verfügbar (' + ((r.error && r.error.message) || r.stderr || '').toString().trim().slice(0, 120) + ').');
  console.log('          Handys (PWA) können so nicht beitreten. Abhilfe: openssl installieren (z. B. Git für Windows),');
  console.log('          oder --cert-dir auf den Ordner KOCOA-Daten der Windows-EXE zeigen, oder --cert/--key angeben.');
  return null;
}
const CERT = loadCert();
const CERT_DER = CERT ? (() => { const m = /-----BEGIN CERTIFICATE-----([^-]+)-----END CERTIFICATE-----/.exec(CERT.cert.toString()); return m ? Buffer.from(m[1].replace(/\s+/g, ''), 'base64') : null; })() : null;
/* T578: Fingerabdruck (SHA-256) zum Vergleichen mit der Anzeige auf dem Telefon */
const CERT_FP = CERT_DER ? crypto.createHash('sha256').update(CERT_DER).digest('hex').toUpperCase().replace(/(..)(?=.)/g, '$1:') : '';

/* ---------- statische Dateien (PWA, Anleitung, Zertifikat) ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const WWW = opt.www ? path.resolve(opt.www) : null;
function anleitung(){
  let t;
  try { t = fs.readFileSync(path.join(HERE, 'feldserver-anleitung.html'), 'utf8'); }
  catch (e){ t = '<!DOCTYPE html><meta charset="utf-8"><h1>Munggi Feldserver</h1><p><a href="/munggi-feldserver.cer">Zertifikat laden</a> – danach auf dem Handy installieren und vertrauen; App: https://{{IP}}:{{PORT}}/ – Sitzung: {{IP}}:{{PORT}}</p>'; }
  if (CERT_FP && t.indexOf('{{FP}}') < 0) t = t.replace(/<\/body>|$/i, m0 => '<p style="font:13px/1.5 monospace;word-break:break-all">Fingerabdruck des Zertifikats (SHA-256) – mit der Anzeige auf dem Telefon vergleichen:<br>{{FP}}</p>' + m0);
  return t.replace(/\{\{IP\}\}/g, mainIp()).replace(/\{\{PORT\}\}/g, String(PORT)).replace(/\{\{FP\}\}/g, CERT_FP);
}
function httpResponse(status, ctype, body, extra){
  const b = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return Buffer.concat([Buffer.from('HTTP/1.1 ' + status + '\r\nContent-Type: ' + ctype + '\r\nContent-Length: ' + b.length + '\r\nConnection: close\r\nCache-Control: no-cache\r\n' + (extra || '') + '\r\n'), b]);
}
/* ---------- T436: Weltkarten (PMTiles) mit Bereichsanfragen ---------- */
const CORS = 'Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Range, If-Match, If-None-Match, X-Munggi-Auth\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges, ETag, X-Munggi-Zeit\r\n';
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
const DROHNE_CORS = 'Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type, X-Munggi-Auth\r\nAccess-Control-Expose-Headers: Location, X-Munggi-Zeit\r\nAccess-Control-Allow-Methods: POST, DELETE, OPTIONS\r\nAccess-Control-Allow-Private-Network: true\r\n';
function drohneAntwort(sock, status, text, extra){ try { sock.end(httpResponse(status, 'text/plain; charset=utf-8', text, DROHNE_CORS + (extra || ''))); } catch (e){} }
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
  const ip = clientIp(sock, head);
  if (failLocked(ip)){ drohneAntwort(sock, '429 Too Many Requests', 'Gesperrt'); return null; }
  const au = httpAuth(head, method, p);
  if (au === 'zeit'){ drohneAntwort(sock, '403 Forbidden', 'Zeit', 'X-Munggi-Zeit: ' + Date.now() + '\r\n'); return null; }
  if (au !== 'ok'){ failAdd(ip); drohneAntwort(sock, '403 Forbidden', 'Anmeldung fehlt'); return null; }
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
  if (p === '/status') return httpResponse('200 OK', 'application/json', JSON.stringify({ feldserver: true, v: 5, ip: mainIp(), port: PORT, tls: !!CERT, fp: CERT_FP, pwa: !!WWW, welt: weltIndex().length }));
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
  const r = from.room;
  /* Leitung: Raumverwaltung (Klartext, nur an den Server) */
  if (!encRe.test(head)){ if (r && from.lead && typeRe.test(head) && typeRe.exec(head)[1] === 'relay_ctl'){ let m = null; try { m = JSON.parse(msg); } catch (e) {} if (m) relayCtl(from, m); } return; }
  /* T576 · T578: die Kennung gehört zur Verbindung (seit T578 aus der Anmeldung) – eine Hülle unter anderer Kennung wird verworfen */
  { const fm = /"from"\s*:\s*"([^"]{0,64})"/.exec(head);
    if (!fm || fm[1] !== from.actor){ from.fremdN = (from.fremdN || 0) + 1; if (from.fremdN === 1){ console.log(new Date().toISOString(), '! Nachricht unter fremder Kennung verworfen'); sendText(from, JSON.stringify({ t: 'relay_err', code: 'actor', msg: 'Nachricht unter fremder Kennung verworfen' })); } return; } }
  /* T474: nur die Art ist sichtbar */
  const km = kindRe.exec(head); const ty = km ? (km[1] === 'p' ? 'peer' : km[1]) : 'enc';
  if (r){
    if (ty === 'snap'){
      const toRelay = /"to"\s*:\s*"relay"/.test(head);
      if (sameRe.test(head)){ if (r.snap) r.dirty = false; if (toRelay) return; }   /* T474: «unverändert» – der gemerkte Stand gilt weiter */
      else if (msg.length < MAX_FRAME){ snapStoreEnc(r, msg); if (toRelay) return; }
    } else if (ty === 'snap_req'){
      /* leerer Raum: gespeicherten Stand liefern; sonst erst, wenn der Beitretende dreimal vergeblich gefragt hat (tr ≥ 3) */
      const trM = trRe.exec(head); const tries = trM ? parseInt(trM[1], 10) : 0;
      if (r.snap && (r.clients.size <= 1 || tries >= 3)){ const out = snapServe(r, from.actor || ''); if (out){ sendTo(from, out); if (r.clients.size <= 1) return; } }
    } else if (ty === 'pos'){ holdPos(r, from.actor, msg); }                                   /* T536: letzte Position je Gerät */
    else if (ty === 'm'){ holdMsg(r, msg); r.dirty = true; }                                  /* T536: Nachrichten an alle, 24 h */
    else if (ty !== 'peer') r.dirty = true;
    if (from.holdDue){ from.holdDue = false; holdServe(r, from); }   /* T536: das Gerät hat sich gemeldet → Vorgehaltenes zustellen (vor der Weitergabe seiner eigenen Nachricht an andere) */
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

/* T578: Antwort auf die Frage prüfen. Erst danach gehört die Verbindung zum Raum. */
function anmelden(sock, msg){
  if (msg.length > 800 || !/^\{\s*"t"\s*:\s*"relay_antwort"/.test(msg)) return;   /* alles andere vor der Anmeldung: still verworfen */
  let m = null; try { m = JSON.parse(msg); } catch (e) {}
  const weg = text => { failAdd(sock.ip); sendText(sock, JSON.stringify({ t: 'relay_err', code: 'code', msg: text })); try { sock.end(Buffer.from([0x88, 0])); } catch (e) {} try { sock.destroy(); } catch (e) {} };
  if (!m || typeof m.actor !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(m.actor) || m.actor === 'relay' || typeof m.h !== 'string') return weg('Anmeldung unvollständig');
  let room = rooms.get(sock.rk) || null, a = room ? room.a : null, neu = null;
  if (!room){
    if (!OPEN || !/^[0-9a-f]{64}$/.test(String(m.a || '')) || !/^[0-9a-f]{8}$/.test(String(m.ct || ''))) return weg('Raum nicht freigegeben');
    a = Buffer.from(m.a, 'hex'); neu = { r: sock.rk, a, ct: String(m.ct) };
  }
  if (!gleich(hmac(a, 'ws|' + sock.nonce + '|' + m.actor).toString('hex'), m.h)) return weg('Falscher Einsatzcode');
  if (neu) room = roomGet(neu, true);
  clearTimeout(sock.anmTimer); sock.ok = true; sock.actor = m.actor; sock.holdDue = true;
  sock.lead = !!(LEADK && typeof m.l === 'string' && gleich(hmac(LEADK.la, 'leitung|' + sock.nonce).toString('hex'), m.l));
  clients.add(sock); sock.room = room; room.clients.add(sock);
  console.log(new Date().toISOString(), '+ Teilnehmer angemeldet' + (sock.encrypted ? ' (wss)' : ' (ws)') + ' · Raum ' + raumName(room) + ' (' + room.clients.size + ' im Raum, ' + clients.size + ' gesamt)' + (sock.lead ? ' · Leitung' : ''));
  sendText(sock, JSON.stringify({ t: 'relay', v: 5, hold: 1, drohne: DROHNE ? 1 : 0, enc: 1, r: room.r, name: room.name, n: room.clients.size, hasSnap: !!room.snap, snapAt: room.snapAt, allow: { d2t: room.d2t, t2d: room.t2d }, lead: sock.lead, open: OPEN, rooms: rooms.size, zeit: Date.now() }));
  if (sock.lead) sendText(sock, roomsMsg());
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
          if ((INTERNET || istKarten) && method !== 'OPTIONS'){   /* T536 · T576 · T578: nur mit Anmeldung (Kopf «X-Munggi-Auth») – Kartenpakete immer, Weltkarten im Internet-Betrieb */
            const ip = clientIp(sock, head);
            if (failLocked(ip)){ sock.end(httpResponse('429 Too Many Requests', 'text/plain; charset=utf-8', 'Gesperrt', CORS)); return; }
            const au = httpAuth(head, method, p0);
            if (au === 'zeit'){ sock.end(httpResponse('403 Forbidden', 'text/plain; charset=utf-8', 'Zeit', CORS + 'X-Munggi-Zeit: ' + Date.now() + '\r\n')); return; }
            if (au !== 'ok'){ failAdd(ip); sock.end(httpResponse('403 Forbidden', 'text/plain; charset=utf-8', 'Anmeldung fehlt', CORS)); return; }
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
      const ip = clientIp(sock, head);
      if (failLocked(ip)){ sock.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\nGesperrt'); return; }
      if (!keyM){ sock.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\nKein WebSocket'); return; }
      /* T578: in der Adresse steht nur die Raum-Kennung (?r=…). Die frühere Form (?code=…, Kopf «c.<Code>») wird nicht mehr angenommen. */
      const rM = /[?&]r=([0-9a-f]{24})(?:&|$)/.exec(url);
      if (!rM){ sock.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n' + (/[?&]code=/.test(url) || /^sec-websocket-protocol:.*\bc\./im.test(head) ? 'Alter App-Stand: dieser Server verlangt die Anmeldung ab T578' : 'Raum fehlt')); return; }
      const room = rooms.get(rM[1]) || null;   /* T432: Raum */
      if (!room && !OPEN){ failAdd(ip); sock.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n' + (rooms.size > 1 ? 'Raum nicht freigegeben' : 'Falscher Einsatzcode')); return; }
      sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + wsAccept(keyM[1].trim()) + '\r\n\r\n');
      upgraded = true; clearTimeout(upgradeTimer);
      try { sock.setKeepAlive(true, 30000); } catch (e) {}   /* T310: tote Mobilfunk-Verbindungen erkennen */
      /* Frage: Zufallswert, den das Gerät mit dem Anmelde-Schlüssel beantwortet (neu: 1 = offener Server, Raum wird mit der Antwort angelegt) */
      sock.nonce = crypto.randomBytes(16).toString('hex'); sock.ip = ip; sock.rk = rM[1]; sock.ok = false;
      sock.anmTimer = setTimeout(() => { if (!sock.ok){ try { sock.destroy(); } catch (e) {} } }, 10000);
      sendText(sock, JSON.stringify({ t: 'relay_frage', v: 5, n: sock.nonce, zeit: Date.now(), neu: room ? 0 : 1 }));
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
          if (!sock.ok){ anmelden(sock, msg); if (!sock.ok && sock.destroyed) return; continue; }   /* T578: vor der Anmeldung wird nichts zugestellt */
          /* T310: Klartext-Ping der App (Mobilfunk-Wächter) nur dem Absender mit Pong beantworten – nicht verteilen */
          if (msg.length < 200 && /"t"\s*:\s*"ping"/.test(msg)){ sendText(sock, '{"t":"pong"}'); continue; }
          /* T322: Rate je Verbindung */
          const nowS = Date.now() / 1000 | 0; if (sock.rateSec !== nowS){ sock.rateSec = nowS; sock.rateN = 0; }
          if (++sock.rateN > MAX_RATE){ if (sock.rateN === MAX_RATE + 1) console.log(new Date().toISOString(), '! Zu viele Nachrichten – gedrosselt'); continue; }
          /* T578: nur verschlüsselte Hüllen; die Raumverwaltung der Leitung bleibt Klartext */
          if (!encRe.test(msg.length > 12 ? msg.slice(0, 12) : msg) && !(sock.lead && /^\{\s*"t"\s*:\s*"relay_ctl"/.test(msg))){
            if (!sock.klarGemeldet){ sock.klarGemeldet = true; sendText(sock, JSON.stringify({ t: 'relay_err', code: 'enc', msg: 'Dieser Server nimmt nur verschlüsselte Nachrichten an (App-Stand ab T578)' })); }
            continue;
          }
          route(sock, msg);
        }
      }
    }
  });
  const drop = () => { clearTimeout(upgradeTimer); clearTimeout(sock.anmTimer); if (clients.delete(sock)){ if (sock.room){ const r = sock.room; r.clients.delete(sock); if (r.snap) roomPersist(r, true);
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
  console.log(' Einsatzcode: ' + (INTERNET ? '(gesetzt – wird nicht angezeigt)' : (SCHL_RE.test(CODE) ? '(Raum-Schlüssel – der Server kennt den Code nicht)' : CODE) + (CODE_GEWUERFELT ? '   (gewürfelt – eigenen Code als 2. Argument, mit --code oder MUNGGI_CODE setzen)' : '')) + (KURZ ? '   ⚠ --kurz: kurze Codes zugelassen (nur Übung)' : ''));
  if (rooms.size > 1 || OPEN) console.log(' Räume:       ' + rooms.size + ' Räume' + (OPEN ? '  (+ neue Codes eröffnen Räume)' : '') + (LEAD ? '  · Leitungs-Code gesetzt' : '  · kein Leitungs-Code (--lead)'));
  console.log(' Gedächtnis:  ' + DATA_DIR + '  (Schnappschuss alle ' + SNAP_SEC + ' s; letzte Position je Gerät, Nachrichten 24 h; ' + (HALTEN ? 'Ablauf nach ' + HALTEN + ' Tagen' : 'kein Ablauf') + ')');
  console.log(' Anmeldung:   Frage und Antwort – der Code geht nie über das Netz · nur verschlüsselte Nachrichten · App-Stand ab T578');
  if (INTERNET) console.log(' Internet:    Sperre nach ' + FAIL_MAX + ' Fehlversuchen · /welt/ und /karten/ nur mit Anmeldung');
  else console.log(' Schutz:      Sperre nach ' + FAIL_MAX + ' Fehlversuchen je Adresse (' + Math.round(FAIL_LOCK / 60000) + ' min) · /karten/ nur mit Anmeldung');
  if (CERT_FP) console.log(' Zertifikat:  SHA-256 ' + CERT_FP);
  if (opt.drohne) console.log(DROHNE ? ' Drohnenbild: /drohne/<Name>/whep → ' + DROHNE.origin + DROHNE.pathname.replace(/\/+$/, '') + '  (nur mit Anmeldung)' : ' Drohnenbild: nicht eingerichtet (' + (INTERNET ? 'nicht im Betrieb --internet' : 'Adresse ungültig: ' + opt.drohne) + ')');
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
