"use strict";

/*
  Webserver von Travelfy.

  Travelfy laeuft unter einem Unterpfad (Standard /travelfy) - auf trex
  hinter dem Verteiler: https://chollet.corvent.ch/travelfy/

  Aufgaben:
    1. Sprung-Sperre: Anfragen, die von einer anderen Anwendung ausgeloest
       wurden (Link, Formular, Bild, Skript, iframe), werden abgewiesen.
    2. /travelfy/api/... -> REST-API (siehe api.js), Daten in SQLite (db.js)
    3. /travelfy/...     -> statische Dateien aus ./public

  Nur Node.js-Standardmodule, keine Abhaengigkeiten, kein npm install.

  Start:  node server.js          (Port 3001, http://localhost:3001/travelfy/)
          node server.js 8081     (anderer Port)
  Umgebung:
          TRAVELFY_DB=pfad.sqlite      Datenbankdatei
          TRAVELFY_IMAGES=ordner       Bilder-Ordner (Standard: "images" neben der Datenbank)
          TRAVELFY_BASE=/travelfy      Unterpfad ("" = ohne Unterpfad)
          TRAVELFY_HOST=127.0.0.1      Netzwerkadresse (Standard: nur lokal,
                                       von aussen nur ueber nginx)
          TRAVELFY_ADMIN_PASSWORD=...  Startpasswort des Admins, nur beim
                                       allerersten Start (sonst zufaellig,
                                       steht dann einmalig im Log)
*/

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const db = require("./db");
const api = require("./api");

/* ------------------------------------------------------- Versionsnummer
   Beim Einspielen schreibt deploy/einspielen.sh (Verteiler) die Datei
   version.json neben server.js - aus Git: "1.<Anzahl Commits>", Kurz-Hash
   und Datum des Commits. Lokal ohne diese Datei: direkt aus dem Git-
   Repository; mit ungespeicherten Aenderungen "+dev" (und neuer Kennung bei
   jedem Start). Jede Aenderung = neuer Commit = neue Nummer. */
const VERSION = loadVersion();

function loadVersion() {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, "version.json"), "utf8"));
    if (v && v.version && v.commit) return { ...v, build: v.commit };
  } catch { /* keine version.json - lokal */ }
  try {
    const git = (...args) => require("node:child_process")
      .execFileSync("git", args, { cwd: __dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const count = git("rev-list", "--count", "HEAD");
    const commit = git("rev-parse", "--short", "HEAD");
    const dirty = git("status", "--porcelain", "--untracked-files=no") !== "";
    return {
      version: `1.${count}${dirty ? "+dev" : ""}`,
      commit,
      date: dirty ? new Date().toISOString() : git("log", "-1", "--format=%cI"),
      build: dirty ? `${commit}-${Date.now().toString(36)}` : commit,
    };
  } catch { /* kein Git */ }
  return { version: "dev", commit: "", date: new Date().toISOString(), build: `dev-${Date.now().toString(36)}` };
}

/** Versionsangaben fuer Seite und /api/health. */
function versionInfo() {
  return { version: VERSION.version, commit: VERSION.commit, date: VERSION.date, build: VERSION.build };
}

const PUBLIC_DIR = path.join(__dirname, "public");
// Bewusst nicht 3000: dort laeuft ueblicherweise das Kochbuch.
const PORT = Number(process.argv[2]) || Number(process.env.TRAVELFY_PORT) || 3001;
const HOST = process.env.TRAVELFY_HOST || "127.0.0.1";
// Unterpfad ohne Schraegstrich am Ende: "/travelfy" (oder "" fuer die Wurzel).
const BASE = normalizeBase(process.env.TRAVELFY_BASE ?? "/travelfy");

function normalizeBase(value) {
  const trimmed = String(value).trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (!/^\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(trimmed)) {
    console.error(`Ungueltiger Unterpfad TRAVELFY_BASE="${value}" - erwartet z.B. /travelfy`);
    process.exit(1);
  }
  return trimmed;
}
const DB_FILE = process.env.TRAVELFY_DB
  ? path.resolve(process.env.TRAVELFY_DB)
  : path.join(__dirname, "travelfy.sqlite");
const INDEX = "index.html";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

/* ------------------------------------------- Sicherheits-Kopfzeilen */

// Gilt fuer jede Antwort. Kern der Abschottung gegen andere Anwendungen:
//  - frame-ancestors/X-Frame-Options: Travelfy laesst sich nirgends einbetten
//  - form-action/connect-src 'self': Travelfy schickt nichts an fremde Server -
//    ausser der Ortssuche der Karte (nominatim.openstreetmap.org, nur der Suchbegriff)
//  - Referrer-Policy same-origin: verlaesst man Travelfy, erfaehrt das Ziel
//    nicht, woher man kommt
//  - COOP same-origin: kein Fenster einer anderen App behaelt einen Griff
//    (window.opener) auf Travelfy und umgekehrt
//  - CORP same-origin: Bilder/Skripte von Travelfy laden nur in Travelfy
const SECURITY_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://tile.openstreetmap.org",   // Karten-Kacheln
    "connect-src 'self' https://nominatim.openstreetmap.org",       // Ortssuche der Karte
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

/* ---------------------------------------------------- Sprung-Sperre */

/** Host, unter dem Travelfy gerade angesprochen wird (hinter einem Proxy: X-Forwarded-Host). */
function ownHost(req) {
  return String(req.headers["x-forwarded-host"] || req.headers.host || "").toLowerCase();
}

function hostOf(url) {
  try { return new URL(url).host.toLowerCase(); } catch { return null; }
}

/** Pfad einer URL, wenn sie auf den eigenen Host zeigt - sonst null. */
function ownPathOf(url, host) {
  try {
    const u = new URL(url);
    return u.host.toLowerCase() === host ? u.pathname : null;
  } catch {
    return null;
  }
}

/** Seite von Travelfy selbst? (Ohne Unterpfad gehoert der ganze Host Travelfy.) */
function isOwnPath(p) {
  return p !== null && (BASE === "" || p === BASE || p.startsWith(BASE + "/"));
}

/** Die Startseite des Verteilers (https://chollet.corvent.ch/). */
function isVerteilerPath(p) {
  return BASE !== "" && (p === "/" || p === "/index.html");
}

/**
 * Wurde die Anfrage von einer anderen Anwendung ausgeloest? Dann liefert
 * die Funktion den Grund, sonst null.
 *
 * Auf trex teilen sich alle Apps einen Host (chollet.corvent.ch/<app>/).
 * Fuer den Browser ist das EINE Herkunft - deshalb zaehlt hier der Pfad
 * der ausloesenden Seite (Referer), nicht nur der Host:
 *   Sec-Fetch-Site "none"         Adresszeile, Lesezeichen, App -> erlaubt
 *   "same-site" / "cross-site"    anderer Host/Port             -> gesperrt
 *   gleicher Host, Referer ...
 *     /travelfy/...               Travelfy selbst               -> erlaubt
 *     /  (Verteiler-Startseite)   nur Seitenaufruf (Kachel)     -> erlaubt
 *     /kochbuch/... o.ae.         andere App                    -> gesperrt
 * Alte Browser ohne Sec-Fetch-Site: dieselbe Pruefung ueber Origin/Referer.
 */
function foreignOrigin(req) {
  const site = req.headers["sec-fetch-site"];
  if (site === "none") return null;
  if (site && site !== "same-origin") return `Sec-Fetch-Site: ${site}`;

  const host = ownHost(req);
  const origin = req.headers.origin;
  if (origin === "null") return "Origin: null";
  if (origin && hostOf(origin) !== host) return `Origin: ${origin}`;

  const navigate = req.headers["sec-fetch-mode"] === "navigate";
  const referer = req.headers.referer;
  if (referer) {
    const from = ownPathOf(referer, host);
    if (isOwnPath(from)) return null;
    if (isVerteilerPath(from) && (navigate || !site)) return null;
    return `Referer: ${referer}`;
  }
  // Ohne Referer (Neuladen mit F5, Service-Worker-Aktualisierung): erlaubt.
  // Keine der Apps erzeugt Links ohne Referer (rel=noreferrer).
  return null;
}

function rejectForeign(req, res, pathname, reason) {
  console.warn(`Sprung-Sperre: ${req.method} ${pathname} abgewiesen (${reason})`);
  if (pathname.startsWith(`${BASE}/api/`)) {
    const body = JSON.stringify({ error: "Anfrage aus einer anderen Anwendung abgelehnt." });
    res.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
    return;
  }
  // Bewusst ohne Link: auch nicht zu Travelfy selbst - sonst waere der
  // Wechsel nur einen Klick weiter doch moeglich.
  res.writeHead(403, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(
    "<!DOCTYPE html><html lang=de><meta charset=utf-8><title>Travelfy – Wechsel gesperrt</title>" +
    "<body><h1>Wechsel gesperrt</h1>" +
    "<p>Travelfy lässt sich nicht aus einer anderen Anwendung heraus öffnen.</p>" +
    "<p>Bitte Travelfy direkt über die Adresszeile, ein Lesezeichen oder die installierte App starten.</p>" +
    "</body></html>"
  );
}

/* ------------------------------------------------- statische Dateien */

async function serveStatic(req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method Not Allowed");
    return;
  }

  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { decoded = null; }
  if (decoded === null) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }
  const relative = decoded === "/" ? INDEX : decoded.slice(1);

  // Versionsnummer als Skript (fuer die Anzeige unten links) und der Service
  // Worker mit der Version im Cache-Namen - so erneuert sich die App-Huelle
  // bei jeder neuen Version von selbst.
  if (relative === "version.js" || relative === "sw.js") {
    let body;
    if (relative === "version.js") {
      body = `self.APP_VERSION = ${JSON.stringify(versionInfo())};\n`;
    } else {
      try { body = (await fsp.readFile(path.join(PUBLIC_DIR, "sw.js"), "utf8")).replace(/__BUILD__/g, VERSION.build); }
      catch { body = null; }
    }
    if (body !== null) {
      const buf = Buffer.from(body, "utf8");
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Content-Length": buf.length, "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : buf);
      return;
    }
  }
  const filePath = path.join(PUBLIC_DIR, path.normalize(relative));

  // Nichts ausserhalb von public/ ausliefern (".." im Pfad).
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  let data;
  try {
    data = await fsp.readFile(filePath);
  } catch {
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!DOCTYPE html><meta charset=utf-8><h1>404 &ndash; nicht gefunden</h1><p>${escapeHtml(pathname)}</p>`);
    return;
  }

  res.writeHead(200, {
    "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
    "Content-Length": data.length,
    "Cache-Control": "no-store",
  });
  res.end(req.method === "HEAD" ? undefined : data);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

/* ------------------------------------------------------------ Server */

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let pathname;
  try {
    pathname = new URL(req.url, "http://internal").pathname;
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }

  res.on("finish", () => {
    console.log(`${req.method} ${pathname} -> ${res.statusCode} (${Date.now() - started} ms)`);
  });

  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);

  const reason = foreignOrigin(req);
  if (reason) {
    rejectForeign(req, res, pathname, reason);
    return;
  }

  // Unterpfad: /travelfy -> /travelfy/ ; "/" nur lokal (hinter nginx kommt
  // er nie an) bequem auf die App umleiten; alles andere gehoert nicht zu Travelfy.
  if (BASE && (pathname === BASE || pathname === "/")) {
    res.writeHead(302, { Location: `${BASE}/`, "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (BASE && !pathname.startsWith(BASE + "/")) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Nicht gefunden");
    return;
  }
  const appPath = pathname.slice(BASE.length);

  try {
    // Versionsnummer: oeffentlich und nie zwischengespeichert - die Anzeige unten
    // links vergleicht damit, ob die offene Seite noch die aktuelle Version ist.
    if (appPath === "/api/version" && req.method === "GET") {
      const buf = Buffer.from(JSON.stringify(versionInfo()), "utf8");
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": buf.length, "Cache-Control": "no-store" });
      res.end(buf);
      return;
    }
    const handledByApi = await api.handle(req, res, appPath);
    if (!handledByApi) await serveStatic(req, res, appPath);
  } catch (err) {
    console.error(`Unbehandelter Fehler bei ${req.method} ${pathname}:`, err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Interner Serverfehler");
    } else {
      res.destroy();
    }
  }
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`Port ${PORT} ist belegt. Starte z.B. mit: node server.js 3002`);
    process.exit(1);
  }
  throw err;
});

/* -------------------------------------------------------- Hochfahren */

const dbExisted = fs.existsSync(DB_FILE);
let generatedAdminPassword = null;

try {
  ({ generatedAdminPassword } = db.open(DB_FILE, {
    adminPassword: process.env.TRAVELFY_ADMIN_PASSWORD,
    imagesDir: process.env.TRAVELFY_IMAGES || undefined,   // Standard: "images" neben der Datenbank
  }));
} catch (err) {
  console.error("Datenbank konnte nicht geoeffnet werden:", err.message);
  process.exit(1);
}

api.configure({ base: BASE });

server.listen(PORT, HOST, () => {
  const stats = db.getStats();
  console.log(`Travelfy laeuft auf http://${HOST === "127.0.0.1" ? "localhost" : HOST}:${PORT}${BASE}/`);
  console.log(`Datenbank: ${DB_FILE}`);
  console.log(`Bilder:    ${db.getImagesDir()}`);
  console.log(
    `Bestand:   ${stats.trips} Reisen, ${stats.stations} Stationen, ${stats.images} Bilder ` +
    `(${(stats.imageBytes / 1024 / 1024).toFixed(2)} MB)`
  );
  console.log(`Benutzer:  ${stats.accounts} (inkl. admin)`);
  if (!dbExisted) console.log("Hinweis:   Datenbank wurde neu angelegt.");
  if (generatedAdminPassword && !process.env.TRAVELFY_ADMIN_PASSWORD) {
    console.log(`Hinweis:   Admin angelegt - Benutzer "${db.ADMIN_USERNAME}", Startpasswort: ${generatedAdminPassword}`);
    console.log("           Bitte nach der ersten Anmeldung unter \"Passwort ändern\" ändern.");
  }
  console.log("Beenden mit Strg+C");
});

/* ------------------------------------------------------ Herunterfahren */

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} empfangen - fahre herunter...`);
  server.close(() => {
    db.close();
    console.log("Datenbank geschlossen. Tschuess.");
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
