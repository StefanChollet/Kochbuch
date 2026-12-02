"use strict";

/* =========================================================================
   Datenschicht von Travelfy - SQLite ueber das eingebaute Modul node:sqlite.
   Keine externen Abhaengigkeiten, keine native Kompilierung.

   Eigene Datenbankdatei (travelfy.sqlite), eigene Benutzer, eigene
   Sitzungen - nichts davon wird mit einer anderen Anwendung geteilt.

   Stationen und Bilder haengen per Fremdschluessel an der Reise und werden
   beim Loeschen mit entfernt (CASCADE). Die Bilddaten liegen als Dateien
   im Bilder-Ordner (Standard: "images" neben der Datenbankdatei, auf trex
   /web/sites/travelfy/data/images); die Datenbank fuehrt nur die Metadaten
   (Name, Format, Groesse, Dateiname, Reihenfolge, Zeit). Auch der Inhalt
   eines Zeichenblatts (mit eingesetzten Fotos) ist eine eigene Datei.
   ========================================================================= */

const { DatabaseSync } = require("node:sqlite");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// 2: Zeichenblaetter bleiben bearbeitbar (images.scene) und behalten ihre Erstellzeit (images.created_at)
// 3: Bilddaten als Dateien im Bilder-Ordner, in der Tabelle nur noch Metadaten (images.file, images.scene_file)
// 4: bearbeitete Fotos behalten ihr Original (images.original_file/_mime/_name) - wiederherstellbar
// 5: Stationen mit eigenem Bericht (stations.report), Bilder gehoeren optional zu einer Station (images.station_id)
// 6: Titelbild einer Reise (trips.cover_image_id) fuer den Kopfbereich der Detailseite
// 7: Stationen mit Zeitraum (stations.date_from/date_to); ein Datum in der Notiz wird uebernommen
// 8: Freigabe einer Reise (trips.published) - freigegebene Reisen sieht jeder, auch zukuenftige
// 9: Freigabedatum (trips.publish_from) - ohne Freigabe sehen nur Besitzer und Admin eine Reise
// 10: Eintraege mit Typ (stations.kind: station/overview/report/map, stations.map_data), Favorit
//     (trips.favorite_station_id), Bilder-Ordner (image_folders, images.folder_id); der Reisebericht
//     der Reise (trips.long_text) wird ein Eintrag vom Typ "report"
// 11: Bildverwaltung: alle Bilder gehoeren der Reise, Ordner mit Unterordnern (image_folders.parent_id);
//     Eintraege bestehen aus Text- und Bildbloecken (stations.blocks), neuer Typ "slideshow"
//     (stations.slides). Bisherige Bilder eines Eintrags landen in einem Ordner mit seinem Namen
//     und als Bildbloecke im Eintrag.
const SCHEMA_VERSION = 11;
// Hoechstgroesse des gespeicherten Zeichenblatt-Inhalts (Objekte samt eingesetzter Fotos)
const MAX_SCENE_CHARS = 20 * 1024 * 1024;
// Kennung dieser Anwendung in der Datenbank: eine fremde Datenbankdatei
// (z.B. die des Kochbuchs) wird beim Start abgelehnt statt still benutzt.
const APP_ID = "travelfy";

// Vorschlaege fuer die Reiseart (hoechstens eine je Reise). Eigene Eingaben
// sind erlaubt; der Client bekommt diese Liste plus alle schon benutzten.
const CATEGORY_OPTIONS = [
  "Städtereise", "Strandurlaub", "Wandern & Berge", "Rundreise", "Roadtrip",
  "Kreuzfahrt", "Camping", "Skiurlaub", "Kulturreise", "Wellness",
  "Abenteuer", "Geschäftsreise",
];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB pro Bild

/** Fehler mit HTTP-Statuscode - die API uebersetzt ihn direkt in die Antwort. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let db = null;

/* ---------------------------------------------------------------- Schema */

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Benutzer. Rolle: 'admin' (genau einer, fest id 0), 'rw' (lesen + schreiben),
-- 'r' (nur lesen). Der CHECK erzwingt: id 0 <=> admin.
CREATE TABLE IF NOT EXISTS accounts (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'rw', 'r')),
  created_at    TEXT NOT NULL,
  CHECK ((id = 0) = (role = 'admin'))
);

-- Gespeichert wird nur der SHA-256 des Tokens, nie das Token selbst.
CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_account_sessions_account ON account_sessions(account_id);

CREATE TABLE IF NOT EXISTS trips (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  short_desc  TEXT NOT NULL DEFAULT '',
  destination TEXT NOT NULL DEFAULT '',
  start_date  TEXT NOT NULL DEFAULT '',
  end_date    TEXT NOT NULL DEFAULT '',
  long_text   TEXT NOT NULL DEFAULT '',
  cover_image_id TEXT,      -- Titelbild (Bild dieser Reise; NULL = erstes Bild bzw. Illustration)
  published   INTEGER NOT NULL DEFAULT 0,  -- 1 = freigegeben: auch andere sehen die Reise
  publish_from TEXT NOT NULL DEFAULT '',   -- Freigabe erst ab diesem Tag (JJJJ-MM-TT; leer = sofort)
  favorite_station_id TEXT,  -- Favorit: dieser Eintrag ist beim Oeffnen der Reise gleich offen
  created_by  INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Reiseart: hoechstens eine je Reise (prueft normalizeCategories).
CREATE TABLE IF NOT EXISTS trip_categories (
  id       TEXT PRIMARY KEY,
  trip_id  TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trip_categories_trip ON trip_categories(trip_id, position);

-- Stationen der Reise (Ort, von - bis, Notiz), Reihenfolge ueber position.
CREATE TABLE IF NOT EXISTS stations (
  id       TEXT PRIMARY KEY,
  trip_id  TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  note     TEXT NOT NULL DEFAULT '',
  date_from TEXT NOT NULL DEFAULT '',  -- JJJJ-MM-TT oder leer
  date_to   TEXT NOT NULL DEFAULT '',
  kind     TEXT NOT NULL DEFAULT 'station',  -- station | overview | report | map | slideshow
  map_data TEXT NOT NULL DEFAULT '',         -- Karte: JSON {places:[{name,lat,lng}], route, view}
  report   TEXT NOT NULL DEFAULT '',   -- alt (bis Schema 10): Text des Eintrags - jetzt in blocks
  blocks   TEXT NOT NULL DEFAULT '',   -- Inhalt: JSON [{type:"text",text} | {type:"image",imageId,align,caption}]
  slides   TEXT NOT NULL DEFAULT '',   -- Diashow: JSON {effect, duration, transition, slides:[{imageId, effect}]}
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stations_trip ON stations(trip_id, position);

CREATE TABLE IF NOT EXISTS images (
  id       TEXT PRIMARY KEY,
  trip_id  TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name     TEXT NOT NULL DEFAULT '',
  mime     TEXT NOT NULL,
  bytes    INTEGER NOT NULL,
  file     TEXT NOT NULL,   -- Bilddatei im Bilder-Ordner, z.B. "mx0ezevgecac35c2.jpg"
  scene_file TEXT,          -- Zeichenblatt-Inhalt als JSON-Datei (NULL = normales Foto)
  position INTEGER NOT NULL,
  created_at TEXT,          -- Erstellzeit; bleibt beim Bearbeiten eines Zeichenblatts erhalten
  original_file TEXT,       -- bearbeitetes Foto: Datei des Originalfotos (NULL = keins)
  original_mime TEXT,
  original_name TEXT,
  station_id TEXT,          -- alt (bis Schema 10): Eintrag des Bildes - seit 11 immer NULL
  folder_id TEXT            -- Ordner der Bildverwaltung (NULL = ohne Ordner)
);

-- Ordner der Bildverwaltung einer Reise, verschachtelt ueber parent_id (NULL = oberste Ebene)
CREATE TABLE IF NOT EXISTS image_folders (
  id         TEXT PRIMARY KEY,
  trip_id    TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  station_id TEXT,          -- alt (bis Schema 10) - seit 11 immer NULL
  parent_id  TEXT,
  name       TEXT NOT NULL,
  position   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_image_folders_trip ON image_folders(trip_id, position);
CREATE INDEX IF NOT EXISTS idx_images_trip ON images(trip_id, position);
`;

/**
 * Oeffnet die Datenbank und bringt das Schema auf Stand. Fehlt der Admin,
 * wird er angelegt; generatedAdminPassword ist dann sein Startpasswort
 * (zufaellig, falls options.adminPassword fehlt), sonst null.
 */
function open(file, options = {}) {
  imagesDir = path.resolve(options.imagesDir || path.join(path.dirname(path.resolve(file)), "images"));
  fs.mkdirSync(imagesDir, { recursive: true });
  db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");

  // Fremde Datenbank? Eine Datei mit Tabellen, aber ohne Travelfy-Kennung
  // gehoert einer anderen Anwendung - nicht anfassen.
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  if (tables.length > 0) {
    const appRow = tables.includes("meta")
      ? db.prepare("SELECT value FROM meta WHERE key = 'app'").get()
      : null;
    if (!appRow || appRow.value !== APP_ID) {
      db.close();
      db = null;
      throw new Error(`Die Datei ${file} ist keine Travelfy-Datenbank (gehoert einer anderen Anwendung).`);
    }
  }

  db.exec(SCHEMA_SQL);
  db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('app', ?)").run(APP_ID);

  // Aeltere Datenbank mit Bilddaten in der Tabelle: einmalig in Dateien umziehen
  const imageColumns = db.prepare("PRAGMA table_info(images)").all().map((c) => c.name);
  if (imageColumns.includes("data")) migrateImagesToFiles(imageColumns);
  // Schema 4: Spalten fuer das Original bearbeiteter Fotos
  const cols4 = db.prepare("PRAGMA table_info(images)").all().map((c) => c.name);
  for (const col of ["original_file", "original_mime", "original_name", "station_id"]) {
    if (!cols4.includes(col)) db.exec(`ALTER TABLE images ADD COLUMN ${col} TEXT`);
  }
  // Schema 6: Titelbild der Reise
  const tripCols = db.prepare("PRAGMA table_info(trips)").all().map((c) => c.name);
  if (!tripCols.includes("cover_image_id")) db.exec("ALTER TABLE trips ADD COLUMN cover_image_id TEXT");
  // Schema 8: Freigabe
  if (!tripCols.includes("published")) db.exec("ALTER TABLE trips ADD COLUMN published INTEGER NOT NULL DEFAULT 0");
  // Schema 9: Freigabedatum
  if (!tripCols.includes("publish_from")) db.exec("ALTER TABLE trips ADD COLUMN publish_from TEXT NOT NULL DEFAULT ''");
  // Schema 10: Favorit
  if (!tripCols.includes("favorite_station_id")) db.exec("ALTER TABLE trips ADD COLUMN favorite_station_id TEXT");
  const imgCols10 = db.prepare("PRAGMA table_info(images)").all().map((c) => c.name);
  if (!imgCols10.includes("folder_id")) db.exec("ALTER TABLE images ADD COLUMN folder_id TEXT");
  // Schema 5: Bericht je Station
  const stationCols = db.prepare("PRAGMA table_info(stations)").all().map((c) => c.name);
  if (!stationCols.includes("report")) db.exec("ALTER TABLE stations ADD COLUMN report TEXT NOT NULL DEFAULT ''");
  // Schema 7: Zeitraum je Station - ein Datum, das bisher in der Notiz stand, wird Von/Bis
  if (!stationCols.includes("date_from")) {
    db.exec("ALTER TABLE stations ADD COLUMN date_from TEXT NOT NULL DEFAULT ''");
    db.exec("ALTER TABLE stations ADD COLUMN date_to TEXT NOT NULL DEFAULT ''");
    migrateStationDates();
  }
  // Schema 10: Eintragstypen; der bisherige Reisebericht der Reise wird ein Eintrag
  if (!db.prepare("PRAGMA table_info(stations)").all().some((c) => c.name === "kind")) {
    db.exec("ALTER TABLE stations ADD COLUMN kind TEXT NOT NULL DEFAULT 'station'");
    db.exec("ALTER TABLE stations ADD COLUMN map_data TEXT NOT NULL DEFAULT ''");
    migrateLongTextToReport();
  }
  // Schema 11: Bildverwaltung (Ordner mit Unterordnern), Text-/Bildbloecke, Diashow
  if (!db.prepare("PRAGMA table_info(image_folders)").all().some((c) => c.name === "parent_id")) {
    db.exec("ALTER TABLE image_folders ADD COLUMN parent_id TEXT");
  }
  if (!db.prepare("PRAGMA table_info(stations)").all().some((c) => c.name === "blocks")) {
    db.exec("ALTER TABLE stations ADD COLUMN blocks TEXT NOT NULL DEFAULT ''");
    db.exec("ALTER TABLE stations ADD COLUMN slides TEXT NOT NULL DEFAULT ''");
    transaction(migrateToLibrary);
  }

  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  if (!row) {
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
  } else if (Number(row.value) > SCHEMA_VERSION) {
    throw new Error(`Datenbank hat Schema-Version ${row.value}, dieser Server kennt nur ${SCHEMA_VERSION}.`);
  } else if (Number(row.value) < SCHEMA_VERSION) {
    db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(SCHEMA_VERSION));
  }

  sweepImageFiles();   // Reste abgebrochener Speicherungen wegraeumen
  const generatedAdminPassword = ensureAdmin(options.adminPassword);
  db.prepare("DELETE FROM account_sessions WHERE expires_at < ?").run(nowIso());
  return { generatedAdminPassword };
}

function close() {
  if (db) db.close();
  db = null;
}

/* ------------------------------------------------------ Bilder-Ordner */

let imagesDir = null;

const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/bmp": "bmp" };

/** Voller Pfad einer Datei im Bilder-Ordner (nur der Dateiname zaehlt). */
function imageFilePath(file) {
  return path.join(imagesDir, path.basename(String(file)));
}

/** Datei sicher schreiben: erst unter Zwischennamen, auf die Platte bringen, dann umbenennen. */
function writeFileSafely(file, data) {
  const target = imageFilePath(file);
  const tmp = `${target}.tmp-${crypto.randomBytes(4).toString("hex")}`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, target);
}

/** Bild- und ggf. Zeichenblatt-Datei schreiben; liefert die Dateinamen fuer die Tabelle. */
function storeImageFiles(id, mime, buf, scene) {
  const file = `${id}.${EXTENSIONS[mime] || "bin"}`;
  writeFileSafely(file, buf);
  let sceneFile = null;
  if (scene) {
    sceneFile = `${id}.scene.json`;
    writeFileSafely(sceneFile, Buffer.from(scene, "utf8"));
  }
  return { file, sceneFile };
}

/**
 * Dateien im Bilder-Ordner entfernen, auf die kein Datensatz mehr zeigt
 * (Bild geloescht, ersetzt, Reise/Benutzer samt Bildern geloescht, oder
 * eine abgebrochene Speicherung). Laeuft nach jeder Aenderung an Bildern -
 * erst nach dem Abschluss der Transaktion, damit ein Zurueckrollen nie
 * Dateien kostet.
 */
function sweepImageFiles() {
  if (!db || !imagesDir) return 0;
  const used = new Set();
  for (const r of db.prepare("SELECT file, scene_file AS sceneFile, original_file AS originalFile FROM images").all()) {
    used.add(r.file);
    if (r.sceneFile) used.add(r.sceneFile);
    if (r.originalFile) used.add(r.originalFile);
  }
  let removed = 0;
  for (const name of fs.readdirSync(imagesDir)) {
    // Nur eigene Dateien anfassen (Kennung.Endung bzw. abgebrochene Zwischendateien)
    if (used.has(name) || !OWN_FILE.test(name)) continue;
    try { fs.unlinkSync(path.join(imagesDir, name)); removed++; }
    catch (err) { console.warn(`Bilddatei ${name} liess sich nicht entfernen: ${err.message}`); }
  }
  return removed;
}

const OWN_FILE = /^[0-9a-z]+.(?:png|jpg|gif|webp|avif|bmp|bin|scene.json)(?:.tmp-[0-9a-f]+)?$/;

/** Fuehrt fn aus und raeumt danach verwaiste Bilddateien weg - auch nach einem Fehler. */
function withSweep(fn) {
  try { return fn(); }
  finally { sweepImageFiles(); }
}

/**
 * Schema 3: Bilddaten (images.data) und Zeichenblatt-Inhalte (images.scene)
 * aus der Tabelle in Dateien umziehen. Erst werden alle Dateien geschrieben,
 * dann die Tabelle in einer Transaktion ohne die Datenspalten neu aufgebaut
 * und zuletzt die Datenbankdatei verkleinert (VACUUM). Bricht es mittendrin
 * ab, bleibt die alte Tabelle stehen und der naechste Start macht es erneut.
 */
function migrateImagesToFiles(columns) {
  const hasScene = columns.includes("scene");
  const hasCreated = columns.includes("created_at");
  const ids = db.prepare("SELECT id FROM images").all().map((r) => r.id);
  console.log(`Bilder ziehen in Dateien um: ${ids.length} Bild(er) -> ${imagesDir}`);
  const readRow = db.prepare(
    `SELECT id, trip_id AS tripId, name, mime, data, position,
            ${hasScene ? "scene" : "NULL AS scene"}, ${hasCreated ? "created_at" : "NULL"} AS createdAt
     FROM images WHERE id = ?`
  );
  const rows = [];
  for (const id of ids) {
    const r = readRow.get(id);              // einzeln lesen: nie alle Bilder gleichzeitig im Speicher
    const buf = Buffer.from(r.data);
    const { file, sceneFile } = storeImageFiles(r.id, r.mime, buf, r.scene);
    rows.push({ id: r.id, tripId: r.tripId, name: r.name, mime: r.mime, position: r.position, createdAt: r.createdAt,
      bytes: buf.length, file, sceneFile });
  }
  transaction(() => {
    db.exec(`CREATE TABLE images_neu (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      file TEXT NOT NULL,
      scene_file TEXT,
      position INTEGER NOT NULL,
      created_at TEXT
    )`);
    const insert = db.prepare(
      "INSERT INTO images_neu (id, trip_id, name, mime, bytes, file, scene_file, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    for (const r of rows) insert.run(r.id, r.tripId, r.name, r.mime, r.bytes, r.file, r.sceneFile, r.position, r.createdAt);
    db.exec("DROP TABLE images");
    db.exec("ALTER TABLE images_neu RENAME TO images");
    db.exec("CREATE INDEX IF NOT EXISTS idx_images_trip ON images(trip_id, position)");
  });
  db.exec("VACUUM");
  console.log(`Bilder-Umzug fertig: ${rows.length} Datei(en), Datenbank ohne Bilddaten.`);
}

/* ------------------------------------------------------------- Helfer */

function makeId() {
  return Date.now().toString(36) + crypto.randomBytes(4).toString("hex");
}

function nowIso() {
  return new Date().toISOString();
}

/** Laeuft fn in einer Transaktion; bei jedem Fehler wird komplett zurueckgerollt. */
function transaction(fn) {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch { /* Rollback-Fehler nicht ueberdecken */ }
    throw err;
  }
}

function text(value, field, { max = 10000, required = false } = {}) {
  const str = value == null ? "" : String(value);
  const trimmed = str.trim();
  if (required && !trimmed) throw new HttpError(400, `Feld "${field}" darf nicht leer sein.`);
  if (str.length > max) {
    throw new HttpError(400, `Feld "${field}" ist zu lang (max. ${max} Zeichen).`);
  }
  return required ? trimmed : str;
}

/**
 * Datum aus einer alten Stations-Notiz: "13.12.2026" oder "Mo., 13.12." (Jahr aus
 * dem Reisebeginn). Nur wenn die Notiz nichts anderes enthaelt - sonst null.
 */
function dateFromNote(note, tripStart) {
  const m = /^(?:[A-Za-zÄÖÜäöü]{2,3}\.?,?\s*)?(\d{1,2})\.(\d{1,2})\.(\d{4})?$/.exec(String(note || "").trim());
  if (!m) return null;
  const day = Number(m[1]), month = Number(m[2]);
  let year = m[3] ? Number(m[3]) : Number(String(tripStart || "").slice(0, 4));
  if (!year) return null;
  const pad = (n) => String(n).padStart(2, "0");
  let iso = `${year}-${pad(month)}-${pad(day)}`;
  if (!m[3] && tripStart && iso < tripStart) iso = `${year + 1}-${pad(month)}-${pad(day)}`;   // ueber Neujahr
  const d = new Date(iso + "T00:00:00Z");
  return d.getUTCDate() === day && d.getUTCMonth() + 1 === month ? iso : null;
}

function migrateLongTextToReport() {
  const trips = db.prepare("SELECT id, long_text AS longText FROM trips WHERE TRIM(long_text) <> ''").all();
  for (const t of trips) {
    const position = db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS p FROM stations WHERE trip_id = ?").get(t.id).p;
    db.prepare("INSERT INTO stations (id, trip_id, name, note, report, position, kind) VALUES (?, ?, 'Reisebericht', '', ?, ?, 'report')")
      .run(makeId(), t.id, t.longText, position);
    db.prepare("UPDATE trips SET long_text = '' WHERE id = ?").run(t.id);
  }
}

/* ---- Eintraege: Typ und Karte ---- */
const ENTRY_KINDS = ["station", "overview", "report", "map", "slideshow"];
function entryKind(value) {
  const k = value == null || value === "" ? "station" : String(value);
  if (!ENTRY_KINDS.includes(k)) throw new HttpError(400, `Unbekannter Eintragstyp "${k}".`);
  return k;
}

/** Karte pruefen und als JSON-Text speichern: Orte (Name, Breite, Laenge), Route ja/nein, Ausschnitt. */
function normalizeMap(value) {
  if (value == null || value === "") return "";
  let m = value;
  if (typeof m === "string") { try { m = JSON.parse(m); } catch { throw new HttpError(400, "Kartendaten sind ungültig."); } }
  if (!m || typeof m !== "object") throw new HttpError(400, "Kartendaten sind ungültig.");
  const num = (v, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 1e6) / 1e6 : null; };
  const places = (Array.isArray(m.places) ? m.places : []).slice(0, 300).map((p) => ({
    name: String((p && p.name) || "").slice(0, 80),
    lat: num(p && p.lat, -90, 90),
    lng: num(p && p.lng, -180, 180),
  })).filter((p) => p.lat !== null && p.lng !== null);
  const out = { places, route: m.route !== false };
  const v = m.view;
  if (v && num(v.lat, -90, 90) !== null && num(v.lng, -180, 180) !== null && num(v.zoom, 1, 19) !== null) {
    out.view = { lat: num(v.lat, -90, 90), lng: num(v.lng, -180, 180), zoom: Math.round(Number(v.zoom)) };
  }
  return JSON.stringify(out);
}
const parseMap = (text) => { if (!text) return null; try { return JSON.parse(text); } catch { return null; } };

/* ---- Inhalt der Eintraege: Text- und Bildbloecke, Diashow ---- */
const IMAGE_ALIGNS = ["left", "right", "full"];
const SLIDE_EFFECTS = ["fade", "slide", "zoom", "none"];
const parseJson = (text, fallback) => { if (!text) return fallback; try { return JSON.parse(text); } catch { return fallback; } };

/** Ids aller Bilder einer Reise (zum Pruefen von Verweisen). */
const tripImageIds = (tripId) => new Set(db.prepare("SELECT id FROM images WHERE trip_id = ?").all(tripId).map((r) => r.id));

/** Bloecke pruefen: Text (max. 20000 Zeichen) oder Bild der Reise mit Ausrichtung und Bildlegende. */
function normalizeBlocks(value, imageIds) {
  if (value == null || value === "") return "[]";
  let list = value;
  if (typeof list === "string") list = parseJson(list, null);
  if (!Array.isArray(list)) throw new HttpError(400, "Inhalt des Eintrags ist ungültig.");
  if (list.length > 300) throw new HttpError(400, "Ein Eintrag hat höchstens 300 Blöcke.");
  const out = [];
  for (const b of list) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "text") {
      const t = text(b.text, "blocks[].text", { max: 20000 });
      out.push({ type: "text", text: t });
    } else if (b.type === "image") {
      const imageId = b.imageId == null ? "" : String(b.imageId);
      if (!imageIds.has(imageId)) continue;            // Bild gibt es nicht (mehr): Block entfaellt
      out.push({ type: "image", imageId, align: IMAGE_ALIGNS.includes(b.align) ? b.align : "full",
        caption: text(b.caption, "blocks[].caption", { max: 200 }).trim() });
    }
  }
  return JSON.stringify(out);
}

/** Diashow pruefen: Uebergang, Anzeigedauer, Uebergangsdauer und Bilder (je mit eigenem Uebergang). */
function normalizeSlides(value, imageIds) {
  if (value == null || value === "") return "";
  let m = value;
  if (typeof m === "string") m = parseJson(m, null);
  if (!m || typeof m !== "object") throw new HttpError(400, "Diashow-Daten sind ungültig.");
  const num = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : def; };
  const slides = (Array.isArray(m.slides) ? m.slides : []).slice(0, 1000)
    .filter((sl) => sl && imageIds.has(String(sl.imageId)))
    .map((sl) => ({ imageId: String(sl.imageId), effect: SLIDE_EFFECTS.includes(sl.effect) ? sl.effect : "" }));
  return JSON.stringify({
    effect: SLIDE_EFFECTS.includes(m.effect) ? m.effect : "fade",
    duration: num(m.duration, 1, 600, 6),
    transition: num(m.transition, 0, 10, 1.5),
    slides,
  });
}

/** Ein Bild wurde ersetzt (bearbeitet / Original wiederhergestellt): Verweise in Bloecken und Diashows nachfuehren. */
function replaceImageRefs(tripId, oldId, newId) {
  const needle = `"${oldId}"`;
  const rows = db.prepare("SELECT id, blocks, slides FROM stations WHERE trip_id = ? AND (instr(blocks, ?) > 0 OR instr(slides, ?) > 0)").all(tripId, needle, needle);
  const upd = db.prepare("UPDATE stations SET blocks = ?, slides = ? WHERE id = ?");
  for (const r of rows) upd.run(r.blocks.split(needle).join(`"${newId}"`), r.slides.split(needle).join(`"${newId}"`), r.id);
}

/** Ein Bild wurde geloescht: aus Bloecken und Diashows entfernen. */
function removeImageRefs(tripId, imageId) {
  const ids = tripImageIds(tripId);
  const rows = db.prepare("SELECT id, blocks, slides FROM stations WHERE trip_id = ? AND (instr(blocks, ?) > 0 OR instr(slides, ?) > 0)").all(tripId, `"${imageId}"`, `"${imageId}"`);
  const upd = db.prepare("UPDATE stations SET blocks = ?, slides = ? WHERE id = ?");
  for (const r of rows) upd.run(normalizeBlocks(r.blocks, ids), normalizeSlides(r.slides, ids), r.id);
}

/**
 * Schema 11: Bisher gehoerten Bilder und Ordner zu einem Eintrag. Jetzt gibt es
 * eine Bildverwaltung je Reise: ein Eintrag mit Bildern bekommt dort einen Ordner
 * mit seinem Namen (seine Ordner werden Unterordner). Im Eintrag selbst werden
 * Text und Bilder zu Bloecken - so bleibt alles sichtbar wie bisher.
 */
function migrateToLibrary() {
  const stations = db.prepare("SELECT id, trip_id AS tripId, name, kind, report FROM stations ORDER BY trip_id, position").all();
  const imagesOf = db.prepare("SELECT id FROM images WHERE station_id = ? ORDER BY position");
  const foldersOf = db.prepare("SELECT id FROM image_folders WHERE station_id = ?");
  const LABELS = { station: "Station", overview: "Reiseübersicht", report: "Reisebericht", map: "Karte" };
  for (const st of stations) {
    const blocks = [];
    if (String(st.report || "").trim()) blocks.push({ type: "text", text: st.report });
    const imgs = imagesOf.all(st.id);
    imgs.forEach((i) => blocks.push({ type: "image", imageId: i.id, align: "full", caption: "" }));
    db.prepare("UPDATE stations SET blocks = ? WHERE id = ?").run(JSON.stringify(blocks), st.id);
    const subs = foldersOf.all(st.id);
    if (!imgs.length && !subs.length) continue;
    const folderId = makeId();
    const position = db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS p FROM image_folders WHERE trip_id = ?").get(st.tripId).p;
    db.prepare("INSERT INTO image_folders (id, trip_id, station_id, parent_id, name, position) VALUES (?, ?, NULL, NULL, ?, ?)")
      .run(folderId, st.tripId, String(st.name || LABELS[st.kind] || "Eintrag").slice(0, 60), position);
    db.prepare("UPDATE image_folders SET parent_id = ?, station_id = NULL WHERE station_id = ?").run(folderId, st.id);
    db.prepare("UPDATE images SET folder_id = ? WHERE station_id = ? AND folder_id IS NULL").run(folderId, st.id);
  }
  db.exec("UPDATE images SET station_id = NULL");
  db.exec("UPDATE image_folders SET station_id = NULL");
}

function migrateStationDates() {
  const rows = db.prepare("SELECT s.id, s.note, t.start_date AS tripStart FROM stations s JOIN trips t ON t.id = s.trip_id").all();
  const upd = db.prepare("UPDATE stations SET date_from = ?, date_to = ?, note = '' WHERE id = ?");
  for (const r of rows) {
    const iso = dateFromNote(r.note, r.tripStart);
    if (iso) upd.run(iso, iso, r.id);
  }
}

/** Zeitraum einer Station pruefen: beide JJJJ-MM-TT oder leer, Bis nicht vor Von. */
function stationDates(input) {
  const from = isoDate(input && input.dateFrom, "dateFrom");
  let to = isoDate(input && input.dateTo, "dateTo");
  if (from && !to) to = from;
  if (from && to && to < from) throw new HttpError(400, "Bei einer Station liegt „bis“ vor „von“.");
  return { dateFrom: from, dateTo: to };
}

/** Datum als JJJJ-MM-TT oder leer. */
function isoDate(value, field) {
  const str = value == null ? "" : String(value).trim();
  if (!str) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str) || Number.isNaN(Date.parse(str))) {
    throw new HttpError(400, `Feld "${field}" muss ein Datum im Format JJJJ-MM-TT sein.`);
  }
  return str;
}

/** Zerlegt "data:image/png;base64,..." in MIME-Typ und Binaerdaten. */
function decodeDataUrl(dataUrl) {
  if (typeof dataUrl !== "string" || !dataUrl) {
    throw new HttpError(400, "Neues Bild ohne Daten - Feld \"dataUrl\" fehlt.");
  }
  const match = /^data:(image\/(?:png|jpeg|gif|webp|avif|bmp));base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) {
    throw new HttpError(415, "Nur Bilder (PNG, JPEG, GIF, WebP, AVIF, BMP) als Base64-Data-URL werden akzeptiert.");
  }
  const buf = Buffer.from(match[2], "base64");
  if (buf.length === 0) throw new HttpError(400, "Bilddaten sind leer.");
  if (buf.length > MAX_IMAGE_BYTES) {
    const mb = (n) => (n / 1024 / 1024).toFixed(1);
    throw new HttpError(413, `Bild ist zu gross (${mb(buf.length)} MB), erlaubt sind ${mb(MAX_IMAGE_BYTES)} MB.`);
  }
  return { mime: match[1], buf };
}

/* -------------------------------------------------------------- Reisen */

const TRIP_SORT_COLUMNS = {
  name: "t.name COLLATE NOCASE",
  destination: "t.destination COLLATE NOCASE",
  startDate: "t.start_date",
  updatedAt: "t.updated_at",
  createdBy: "a.username COLLATE NOCASE",
};
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
/** Wert fuer den Reiseart-Filter "ohne Reiseart". */
const NO_CATEGORY = "-";

/** Escaped % und _ (LIKE-Platzhalter) sowie das Escape-Zeichen selbst. */
function escapeLike(term) {
  return term.replace(/[\\%_]/g, (c) => "\\" + c);
}

/**
 * WHERE der Uebersicht. Die Suche prueft Name, Kurzbeschreibung, Reiseziel,
 * Stationen, Reiseart und Benutzername. Tabellenalias im Aufrufer: t.
 */
function buildSearchWhere(term, viewer = null, filters = {}) {
  const conditions = [];
  const params = [];
  const vis = visibilitySql(viewer);
  if (vis) { conditions.push(vis.sql); params.push(...vis.params); }
  if (term) {
    const like = `%${escapeLike(term)}%`;
    conditions.push(`(t.name LIKE ? ESCAPE '\\'
       OR t.short_desc LIKE ? ESCAPE '\\'
       OR t.destination LIKE ? ESCAPE '\\'
       OR EXISTS (SELECT 1 FROM stations ss WHERE ss.trip_id = t.id AND ss.name LIKE ? ESCAPE '\\')
       OR EXISTS (SELECT 1 FROM trip_categories sc WHERE sc.trip_id = t.id AND sc.name LIKE ? ESCAPE '\\')
       OR EXISTS (SELECT 1 FROM accounts sa WHERE sa.id = t.created_by AND sa.username LIKE ? ESCAPE '\\'))`);
    params.push(like, like, like, like, like, like);
  }
  const category = filters.category == null ? "" : String(filters.category).trim();
  if (category === NO_CATEGORY) {
    conditions.push("NOT EXISTS (SELECT 1 FROM trip_categories fc WHERE fc.trip_id = t.id)");
  } else if (category) {
    conditions.push("EXISTS (SELECT 1 FROM trip_categories fc WHERE fc.trip_id = t.id AND fc.name = ? COLLATE NOCASE)");
    params.push(category);
  }
  if (filters.createdBy != null && filters.createdBy !== "") {
    const createdBy = Math.trunc(Number(filters.createdBy));
    if (!Number.isFinite(createdBy)) throw new HttpError(400, 'Feld "createdBy" muss eine Benutzer-id sein.');
    conditions.push("t.created_by = ?");
    params.push(createdBy);
  }
  // Nur Reisen, die an oder nach diesem Tag beginnen (Seitenleiste "Naechste Reisen").
  const fromDate = isoDate(filters.fromDate, "fromDate");
  if (fromDate) {
    conditions.push("t.start_date >= ?");
    params.push(fromDate);
  }
  return { where: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

/** Uebersicht mit Suche, Sortierung und Seitenteilung - alles in SQL. */
function listTripsPage(options = {}) {
  const sortBy = TRIP_SORT_COLUMNS[options.sortBy] ? options.sortBy : "name";
  const sortDir = options.sortDir === "desc" ? "DESC" : "ASC";
  const term = text(options.search, "search", { max: 100 }).trim();
  const page = Math.max(1, Math.trunc(Number(options.page)) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(Number(options.pageSize)) || DEFAULT_PAGE_SIZE));

  const { where, params } = buildSearchWhere(term, options.viewer || null, {
    category: options.category,
    createdBy: options.createdBy,
    fromDate: options.fromDate,
  });

  const total = db.prepare(`SELECT COUNT(*) AS n FROM trips t ${where}`).get(...params).n;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;

  const items = db.prepare(`
    SELECT t.id, t.name, t.short_desc AS shortDesc, t.destination,
           t.start_date AS startDate, t.end_date AS endDate, t.updated_at AS updatedAt,
           t.created_by AS createdBy, a.username AS createdByName, t.published, t.publish_from AS publishFrom,
           (SELECT name FROM trip_categories c WHERE c.trip_id = t.id ORDER BY position LIMIT 1) AS category,
           (SELECT COUNT(*) FROM stations s WHERE s.trip_id = t.id) AS stationCount,
           (SELECT COUNT(*) FROM images g   WHERE g.trip_id = t.id) AS imageCount
    FROM trips t
    LEFT JOIN accounts a ON a.id = t.created_by
    ${where}
    ORDER BY ${TRIP_SORT_COLUMNS[sortBy]} ${sortDir}, t.id ${sortDir}
    LIMIT ? OFFSET ?
  `).all(...params, pageSize, offset).map((t) => {
    const phase = tripPhase(t.startDate, t.endDate);
    return { ...t, published: !!t.published, isPublic: isReleased(t.published, t.publishFrom), phase, canEdit: mayEdit(options.viewer || null, t.createdBy, phase) };
  });

  return { items, total, page: safePage, pageSize, totalPages };
}

/** Auswahl fuer die Filter der Uebersicht - nur was im sichtbaren Bestand vorkommt. */
function listTripFilters(viewer = null) {
  const vis = visibilitySql(viewer);
  const scope = vis ? `WHERE ${vis.sql}` : "";
  const params = vis ? vis.params : [];
  const categories = db.prepare(`
    SELECT DISTINCT c.name FROM trip_categories c JOIN trips t ON t.id = c.trip_id
    ${scope} ORDER BY c.name COLLATE NOCASE
  `).all(...params).map((row) => row.name);
  const owners = db.prepare(`
    SELECT DISTINCT a.id, a.username FROM trips t JOIN accounts a ON a.id = t.created_by
    ${scope} ORDER BY a.username COLLATE NOCASE
  `).all(...params).map((row) => ({ id: row.id, username: row.username }));
  const withoutCategory = db.prepare(`
    SELECT COUNT(*) AS n FROM trips t
    WHERE ${vis ? `${vis.sql} AND ` : ""}NOT EXISTS (SELECT 1 FROM trip_categories c WHERE c.trip_id = t.id)
  `).get(...params).n > 0;
  return { categories, owners, withoutCategory };
}

function getTrip(id) {
  const trip = db.prepare(`
    SELECT t.id, t.name, t.short_desc AS shortDesc, t.destination,
           t.start_date AS startDate, t.end_date AS endDate, t.long_text AS longText,
           t.created_at AS createdAt, t.updated_at AS updatedAt,
           t.created_by AS createdBy, a.username AS createdByName, t.published, t.publish_from AS publishFrom,
           (SELECT g.id FROM images g WHERE g.id = t.cover_image_id AND g.trip_id = t.id) AS coverImageId,
           (SELECT s.id FROM stations s WHERE s.id = t.favorite_station_id AND s.trip_id = t.id) AS favoriteStationId
    FROM trips t LEFT JOIN accounts a ON a.id = t.created_by
    WHERE t.id = ?
  `).get(id);
  if (!trip) return null;

  trip.stations = db.prepare(`
    SELECT id, kind, name, note, date_from AS dateFrom, date_to AS dateTo, map_data AS mapData, blocks, slides
    FROM stations WHERE trip_id = ? ORDER BY position
  `).all(id).map((s) => ({ ...s, mapData: parseMap(s.mapData), blocks: parseJson(s.blocks, []), slides: parseJson(s.slides, null) }));
  trip.folders = db.prepare(`
    SELECT id, parent_id AS parentId, name FROM image_folders WHERE trip_id = ? ORDER BY position
  `).all(id);

  trip.categories = db.prepare(`
    SELECT name FROM trip_categories WHERE trip_id = ? ORDER BY position
  `).all(id).map((c) => c.name);

  trip.phase = tripPhase(trip.startDate, trip.endDate);
  trip.isPublic = isReleased(trip.published, trip.publishFrom);
  trip.published = !!trip.published;
  // Nur Metadaten - die Bilddatei kommt ueber GET /api/images/:id.
  trip.images = db.prepare(`
    SELECT id, name, mime, bytes, created_at AS createdAt, (scene_file IS NOT NULL) AS hasScene,
           (original_file IS NOT NULL) AS hasOriginal, original_name AS originalName, folder_id AS folderId
    FROM images WHERE trip_id = ? ORDER BY position
  `).all(id).map((img) => ({ ...img, hasScene: !!img.hasScene, hasOriginal: !!img.hasOriginal, url: `api/images/${img.id}` }));

  return trip;
}

/**
 * Stationen speichern. Stationen behalten ihre Kennung (Bilder haengen daran):
 * mit id = aendern (Name, Notiz, Bericht, Reihenfolge), ohne id = neu.
 * Nicht genannte Stationen bleiben bestehen - entfernt wird eine Station
 * sofort und einzeln (deleteStation). Nur eine alte Seite, die Stationen
 * ganz ohne Kennungen schickt, ersetzt die Liste noch wie frueher.
 */
function writeStations(tripId, stations) {
  const existing = new Set(db.prepare("SELECT id FROM stations WHERE trip_id = ?").all(tripId).map((r) => r.id));
  const legacy = existing.size > 0 && stations.length > 0 && stations.every((st) => !st || !st.id);
  if (legacy) {
    db.prepare("UPDATE images SET station_id = NULL WHERE trip_id = ?").run(tripId);
    db.prepare("DELETE FROM stations WHERE trip_id = ?").run(tripId);
    existing.clear();
  }
  const imageIds = tripImageIds(tripId);
  const update = db.prepare("UPDATE stations SET name = ?, note = ?, date_from = ?, date_to = ?, position = ?, kind = ?, map_data = ?, blocks = COALESCE(?, blocks), slides = COALESCE(?, slides) WHERE id = ? AND trip_id = ?");
  const insert = db.prepare("INSERT INTO stations (id, trip_id, name, note, date_from, date_to, report, position, kind, map_data, blocks, slides) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)");
  stations.forEach((st, index) => {
    const name = text(st && st.name, "stations[].name", { max: 80 }).trim();
    const note = text(st && st.note, "stations[].note", { max: 60 }).trim();
    const { dateFrom, dateTo } = stationDates(st);
    const kind = entryKind(st && st.kind);
    const mapData = normalizeMap(st && st.mapData);
    // Inhalt: fehlt er, bleibt der gespeicherte (alte Seite); ein alter "report" wird ein Textblock
    let blocks = st && st.blocks !== undefined ? normalizeBlocks(st.blocks, imageIds) : null;
    if (blocks === null && st && typeof st.report === "string" && st.report.trim()) blocks = normalizeBlocks([{ type: "text", text: st.report }], imageIds);
    const slides = st && st.slides !== undefined ? normalizeSlides(st.slides, imageIds) : null;
    const id = st && st.id ? String(st.id) : null;
    if (id && existing.has(id)) {
      update.run(name || "(ohne Namen)", note, dateFrom, dateTo, index, kind, mapData, blocks, slides, id, tripId);
    } else if (name) {
      insert.run(makeId(), tripId, name, note, dateFrom, dateTo, index, kind, mapData, blocks || "[]", slides || "");   // leere neue Zeilen still verwerfen
    }
  });
}

/** Titelbild der Reise sofort setzen (Bild dieser Reise) oder entfernen (null). */
function setCoverImage(tripId, imageId) {
  const id = imageId == null || imageId === "" ? null : String(imageId);
  if (id && !db.prepare("SELECT 1 FROM images WHERE id = ? AND trip_id = ?").get(id, tripId)) {
    throw new HttpError(400, "Dieses Bild gehört nicht zur Reise.");
  }
  db.prepare("UPDATE trips SET cover_image_id = ?, updated_at = ? WHERE id = ?").run(id, nowIso(), tripId);
  return { coverImageId: id };
}

/** Eine Station sofort anlegen (hinten angehaengt). */
function addStation(tripId, input) {
  const name = text(input && input.name, "name", { max: 80, required: true }).trim();
  if (!name) throw new HttpError(400, "Der Eintrag braucht einen Namen.");
  const note = text(input && input.note, "note", { max: 60 }).trim();
  const { dateFrom, dateTo } = stationDates(input);
  const kind = entryKind(input && input.kind);
  const mapData = normalizeMap(input && input.mapData);
  return transaction(() => {
    if (!db.prepare("SELECT 1 FROM trips WHERE id = ?").get(tripId)) throw new HttpError(404, `Reise "${tripId}" nicht gefunden.`);
    const position = db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS p FROM stations WHERE trip_id = ?").get(tripId).p;
    const id = makeId();
    const slides = kind === "slideshow" ? normalizeSlides({}, new Set()) : "";
    db.prepare("INSERT INTO stations (id, trip_id, name, note, date_from, date_to, report, position, kind, map_data, blocks, slides) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, '[]', ?)")
      .run(id, tripId, name, note, dateFrom, dateTo, position, kind, mapData, slides);
    db.prepare("UPDATE trips SET updated_at = ? WHERE id = ?").run(nowIso(), tripId);
    return { id, kind, name, note, dateFrom, dateTo, mapData: parseMap(mapData), blocks: [], slides: parseJson(slides, null) };
  });
}

/** Reise einer Station (oder null). */
function stationTripId(stationId) {
  const row = db.prepare("SELECT trip_id AS tripId FROM stations WHERE id = ?").get(String(stationId));
  return row ? row.tripId : null;
}

/** Eintrag sofort entfernen - die Bilder bleiben in der Bildverwaltung der Reise. */
function deleteStation(stationId) {
  return transaction(() => {
    const tripId = stationTripId(stationId);
    if (!tripId) return { deleted: false };
    db.prepare("UPDATE trips SET favorite_station_id = NULL WHERE favorite_station_id = ?").run(String(stationId));
    db.prepare("DELETE FROM stations WHERE id = ?").run(String(stationId));
    db.prepare("UPDATE trips SET updated_at = ? WHERE id = ?").run(nowIso(), tripId);
    return { deleted: true };
  });
}

/** Station eines Bildes pruefen: muss zur selben Reise gehoeren (null = ohne Station). */
function validStationId(tripId, stationId) {
  if (stationId == null || stationId === "") return null;
  if (stationTripId(stationId) !== tripId) throw new HttpError(400, "Diese Station gehört nicht zur Reise.");
  return String(stationId);
}

/** Bild sofort in einen Ordner der Bildverwaltung legen (null = ohne Ordner) - hinten angehaengt. */
function setImageFolder(imageId, folderId) {
  return transaction(() => {
    const row = db.prepare("SELECT trip_id AS tripId FROM images WHERE id = ?").get(String(imageId));
    if (!row) throw new HttpError(404, `Bild "${imageId}" nicht gefunden.`);
    const fid = validFolderId(row.tripId, folderId);
    const position = db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS p FROM images WHERE trip_id = ?").get(row.tripId).p;
    db.prepare("UPDATE images SET folder_id = ?, position = ? WHERE id = ?").run(fid, position, String(imageId));
    db.prepare("UPDATE trips SET updated_at = ? WHERE id = ?").run(nowIso(), row.tripId);
    return { id: String(imageId), folderId: fid };
  });
}

/** Ordner pruefen: gehoert zur Reise (null = ohne Ordner). */
function validFolderId(tripId, folderId) {
  if (folderId == null || folderId === "") return null;
  if (folderTripId(folderId) !== tripId) throw new HttpError(400, "Dieser Ordner gehört nicht zur Reise.");
  return String(folderId);
}

/* ---- Ordner der Bildverwaltung: sofort anlegen, umbenennen/verschieben, entfernen ---- */
function folderTripId(folderId) {
  const row = db.prepare("SELECT trip_id AS tripId FROM image_folders WHERE id = ?").get(String(folderId));
  return row ? row.tripId : null;
}

/** Oberordner pruefen: gehoert zur Reise und liegt nicht im Ordner selbst (keine Schleife). */
function validParentId(tripId, parentId, folderId = null) {
  const pid = validFolderId(tripId, parentId);
  for (let cur = pid, guard = 0; cur && guard < 1000; guard++) {
    if (cur === folderId) throw new HttpError(400, "Ein Ordner kann nicht in sich selbst liegen.");
    const row = db.prepare("SELECT parent_id AS parentId FROM image_folders WHERE id = ?").get(cur);
    cur = row ? row.parentId : null;
  }
  return pid;
}

function addFolder(tripId, input) {
  const name = text(input && input.name, "name", { max: 60, required: true }).trim();
  if (!name) throw new HttpError(400, "Der Ordner braucht einen Namen.");
  return transaction(() => {
    const parentId = validParentId(tripId, input && input.parentId);
    const position = db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS p FROM image_folders WHERE trip_id = ?").get(tripId).p;
    const id = makeId();
    db.prepare("INSERT INTO image_folders (id, trip_id, station_id, parent_id, name, position) VALUES (?, ?, NULL, ?, ?, ?)").run(id, tripId, parentId, name, position);
    return { id, parentId, name };
  });
}

/** Ordner umbenennen ({ name }) und/oder verschieben ({ parentId }, null = oberste Ebene). */
function updateFolder(folderId, input) {
  return transaction(() => {
    const row = db.prepare("SELECT trip_id AS tripId, name, parent_id AS parentId FROM image_folders WHERE id = ?").get(String(folderId));
    if (!row) throw new HttpError(404, `Ordner "${folderId}" nicht gefunden.`);
    let name = row.name, parentId = row.parentId;
    if (input && input.name !== undefined) {
      name = text(input.name, "name", { max: 60, required: true }).trim();
      if (!name) throw new HttpError(400, "Der Ordner braucht einen Namen.");
    }
    if (input && input.parentId !== undefined) parentId = validParentId(row.tripId, input.parentId, String(folderId));
    db.prepare("UPDATE image_folders SET name = ?, parent_id = ? WHERE id = ?").run(name, parentId, String(folderId));
    return { id: String(folderId), name, parentId };
  });
}

/** Ordner entfernen - seine Bilder und Unterordner rutschen eine Ebene hoeher. */
function deleteFolder(folderId) {
  return transaction(() => {
    const row = db.prepare("SELECT parent_id AS parentId FROM image_folders WHERE id = ?").get(String(folderId));
    if (!row) return { movedImages: 0 };
    const moved = db.prepare("UPDATE images SET folder_id = ? WHERE folder_id = ?").run(row.parentId, String(folderId)).changes;
    db.prepare("UPDATE image_folders SET parent_id = ? WHERE parent_id = ?").run(row.parentId, String(folderId));
    db.prepare("DELETE FROM image_folders WHERE id = ?").run(String(folderId));
    return { movedImages: moved, parentId: row.parentId };
  });
}

/** Reihenfolge der Eintraege sofort speichern: genannte vorne, uebrige dahinter. */
function setStationOrder(tripId, ids) {
  if (!Array.isArray(ids)) throw new HttpError(400, 'Feld "ids" muss eine Liste sein.');
  return transaction(() => {
    const current = db.prepare("SELECT id FROM stations WHERE trip_id = ? ORDER BY position").all(tripId).map((r) => r.id);
    const known = new Set(current);
    const front = [...new Set(ids.map(String))].filter((id) => known.has(id));
    const rest = current.filter((id) => !front.includes(id));
    const upd = db.prepare("UPDATE stations SET position = ? WHERE id = ?");
    [...front, ...rest].forEach((id, i) => upd.run(i, id));
    db.prepare("UPDATE trips SET updated_at = ? WHERE id = ?").run(nowIso(), tripId);
    return { ids: [...front, ...rest] };
  });
}

/** Favorit der Reise sofort setzen (Eintrag dieser Reise) oder entfernen (null). */
function setFavorite(tripId, stationId) {
  const sid = validStationId(tripId, stationId);
  db.prepare("UPDATE trips SET favorite_station_id = ? WHERE id = ?").run(sid, tripId);
  return { favoriteStationId: sid };
}

function writeCategories(tripId, categories) {
  db.prepare("DELETE FROM trip_categories WHERE trip_id = ?").run(tripId);
  const insert = db.prepare(
    "INSERT INTO trip_categories (id, trip_id, name, position) VALUES (?, ?, ?, ?)"
  );
  categories.forEach((name, index) => insert.run(makeId(), tripId, name, index));
}

function writeImages(tripId, images) {
  // Der Client schickt fuer bestehende Bilder nur die id, die Bytes liegen allein hier.
  const existing = new Set(
    db.prepare("SELECT id FROM images WHERE trip_id = ?").all(tripId).map((r) => r.id)
  );
  const kept = new Set();
  for (const img of images) {
    if (img && img.id && existing.has(img.id)) kept.add(img.id);
  }

  const remove = db.prepare("DELETE FROM images WHERE id = ?");
  for (const id of existing) {
    if (!kept.has(id)) remove.run(id);
  }

  const reposition = db.prepare("UPDATE images SET position = ?, name = ? WHERE id = ?");
  const insert = db.prepare(
    "INSERT INTO images (id, trip_id, name, mime, bytes, file, scene_file, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  images.forEach((img, index) => {
    const name = text(img && img.name, "images[].name", { max: 200 });
    if (img && img.id && kept.has(img.id)) {
      reposition.run(index, name, img.id);
    } else {
      const { mime, buf } = decodeDataUrl(img && img.dataUrl);
      const scene = normalizeScene(img.scene);
      const id = makeId();
      const { file, sceneFile } = storeImageFiles(id, mime, buf, scene);
      insert.run(id, tripId, name, mime, buf.length, file, sceneFile, index, normalizeCreatedAt(img.createdAt));
    }
  });
}

/** Zeichenblatt-Inhalt: JSON-Text mit { version, elements: [...] } oder nichts. */
function normalizeScene(scene) {
  if (scene == null || scene === "") return null;
  if (typeof scene !== "string") throw new HttpError(400, 'Feld "images[].scene" muss Text (JSON) sein.');
  if (scene.length > MAX_SCENE_CHARS) {
    throw new HttpError(413, `Zeichenblatt zu gross (max. ${MAX_SCENE_CHARS / 1024 / 1024} MB) - bitte weniger oder kleinere Fotos einsetzen.`);
  }
  let parsed;
  try { parsed = JSON.parse(scene); } catch { throw new HttpError(400, "Zeichenblatt-Inhalt ist kein gueltiges JSON."); }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.elements)) {
    throw new HttpError(400, "Zeichenblatt-Inhalt hat kein gueltiges Format.");
  }
  return scene;
}

/** Erstellzeit eines neuen Bildes: mitgeschickt (bearbeitetes Zeichenblatt behaelt seine) oder jetzt. */
function normalizeCreatedAt(value) {
  if (value == null || value === "") return nowIso();
  const t = Date.parse(String(value));
  if (!Number.isFinite(t) || t > Date.now() + 86400000) throw new HttpError(400, 'Feld "images[].createdAt" ist kein gueltiger Zeitpunkt.');
  return new Date(t).toISOString();
}

/** Gespeicherter Inhalt eines Zeichenblatts (JSON-Text) oder null. */
function getImageScene(id) {
  const row = db.prepare("SELECT trip_id AS tripId, scene_file AS sceneFile FROM images WHERE id = ?").get(id);
  if (!row) return null;
  let scene = null;
  if (row.sceneFile) {
    try { scene = fs.readFileSync(imageFilePath(row.sceneFile), "utf8"); }
    catch (err) { console.warn(`Zeichenblatt-Datei ${row.sceneFile} fehlt: ${err.message}`); }
  }
  return { tripId: row.tripId, scene };
}

function normalizeTripInput(input) {
  if (!input || typeof input !== "object") {
    throw new HttpError(400, "Reise-Daten fehlen oder sind kein Objekt.");
  }
  const stations = input.stations == null ? [] : input.stations;
  // images: komplette Liste (nur noch beim Anlegen) - fehlt sie, bleiben die Bilder unberuehrt.
  // addImages: noch nicht sofort gespeicherte neue Bilder, werden angehaengt.
  const images = input.images == null ? null : input.images;
  const addImages = input.addImages == null ? [] : input.addImages;
  if (!Array.isArray(stations)) throw new HttpError(400, 'Feld "stations" muss eine Liste sein.');
  if (images !== null && !Array.isArray(images)) throw new HttpError(400, 'Feld "images" muss eine Liste sein.');
  if (!Array.isArray(addImages)) throw new HttpError(400, 'Feld "addImages" muss eine Liste sein.');
  const startDate = isoDate(input.startDate, "startDate");
  const endDate = isoDate(input.endDate, "endDate");
  if (startDate && endDate && endDate < startDate) {
    throw new HttpError(400, "Das Enddatum liegt vor dem Startdatum.");
  }
  return {
    name: text(input.name, "name", { max: 80, required: true }),
    shortDesc: text(input.shortDesc, "shortDesc", { max: 150 }).trim(),
    destination: text(input.destination, "destination", { max: 80 }).trim(),
    startDate,
    endDate,
    longText: input.longText === undefined ? undefined : text(input.longText, "longText", { max: 20000 }),   // alt: Reisebericht ist jetzt ein Eintrag
    published: input.published === undefined ? undefined : !!input.published,
    publishFrom: input.publishFrom === undefined ? undefined : isoDate(input.publishFrom, "publishFrom"),
    categories: normalizeCategories(input.categories),
    stations,
    images,
    addImages,
  };
}

/** Reiseart: Liste mit hoechstens einem Text (leer = keine Reiseart). */
function normalizeCategories(list) {
  if (list == null) list = [];
  if (!Array.isArray(list)) throw new HttpError(400, 'Feld "categories" muss eine Liste sein.');
  const seen = new Set();
  const result = [];
  for (const value of list) {
    const name = text(value, "categories[]", { max: 40 }).trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    result.push(name);
  }
  if (result.length > 1) throw new HttpError(400, "Eine Reise kann nur eine Reiseart haben.");
  return result;
}

function createTrip(input, accountId) {
  const data = normalizeTripInput(input);
  const id = makeId();
  return withSweep(() => transaction(() => {
    const ts = nowIso();
    db.prepare(`
      INSERT INTO trips (id, name, short_desc, destination, start_date, end_date, long_text, published, publish_from, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, data.name, data.shortDesc, data.destination, data.startDate, data.endDate, data.longText || "", data.published ? 1 : 0, data.publishFrom || "", accountId, ts, ts);
    writeCategories(id, data.categories);
    writeStations(id, data.stations);
    writeImages(id, [...(data.images || []), ...data.addImages]);
    return getTrip(id);
  }));
}

function updateTrip(id, input) {
  const data = normalizeTripInput(input);
  return withSweep(() => transaction(() => {
    if (!db.prepare("SELECT 1 FROM trips WHERE id = ?").get(id)) {
      throw new HttpError(404, `Reise "${id}" nicht gefunden.`);
    }
    db.prepare(`
      UPDATE trips SET name = ?, short_desc = ?, destination = ?, start_date = ?, end_date = ?,
                       long_text = COALESCE(?, long_text), updated_at = ?
      WHERE id = ?
    `).run(data.name, data.shortDesc, data.destination, data.startDate, data.endDate, data.longText === undefined ? null : data.longText, nowIso(), id);
    if (data.published !== undefined) db.prepare("UPDATE trips SET published = ? WHERE id = ?").run(data.published ? 1 : 0, id);
    if (data.publishFrom !== undefined) db.prepare("UPDATE trips SET publish_from = ? WHERE id = ?").run(data.publishFrom, id);
    writeCategories(id, data.categories);
    writeStations(id, data.stations);
    // Bilder werden sofort einzeln gespeichert/geloescht/geordnet. Speichern
    // der Reise loescht deshalb nie Bilder - nur die alte Komplett-Liste tut das.
    if (data.images) writeImages(id, data.images);
    for (const img of data.addImages) insertImage(id, img);
    return getTrip(id);
  }));
}

function deleteTrip(id) {
  // Stationen und Bilder verschwinden per ON DELETE CASCADE mit.
  return withSweep(() => db.prepare("DELETE FROM trips WHERE id = ?").run(id).changes > 0);
}

/* -------------------------------------------------------------- Bilder */

/**
 * Ein Bild sofort dauerhaft zur Reise speichern (Foto hochgeladen oder
 * Zeichenblatt uebernommen) - unabhaengig vom "Speichern" der Reise.
 * Mit replaces: ersetzt dieses Bild an seiner Stelle und behaelt seine
 * Erstellzeit (bearbeitetes Zeichenblatt). Das neue Bild bekommt immer eine
 * neue id, denn die Bild-Adressen werden als unveraenderlich zwischengespeichert.
 */
function addImage(tripId, input) {
  return withSweep(() => transaction(() => {
    if (!db.prepare("SELECT 1 FROM trips WHERE id = ?").get(tripId)) {
      throw new HttpError(404, `Reise "${tripId}" nicht gefunden.`);
    }
    const saved = insertImage(tripId, input);
    db.prepare("UPDATE trips SET updated_at = ? WHERE id = ?").run(nowIso(), tripId);
    return saved;
  }));
}

/** Ein Bild einfuegen (innerhalb einer Transaktion): angehaengt oder an Stelle von input.replaces. */
function insertImage(tripId, input) {
  if (!input || typeof input !== "object") throw new HttpError(400, "Bild-Daten fehlen.");
  const name = text(input.name, "name", { max: 200 });
  const { mime, buf } = decodeDataUrl(input.dataUrl);
  const scene = normalizeScene(input.scene);
  const old = input.replaces
    ? db.prepare(`SELECT id, name, mime, file, scene_file AS sceneFile, position, created_at AS createdAt,
                         original_file AS originalFile, original_mime AS originalMime, original_name AS originalName,
                         folder_id AS folderId
                  FROM images WHERE id = ? AND trip_id = ?`).get(String(input.replaces), tripId)
    : null;
  // Ordner: mitgeschickt, sonst der des ersetzten Bildes
  const folderId = input.folderId !== undefined ? validFolderId(tripId, input.folderId) : (old ? old.folderId : null);
  // Original behalten: wird ein (noch unbearbeitetes) Foto ersetzt, ist seine Datei das
  // Original; ein schon bearbeitetes Foto reicht sein Original weiter. Zeichenblaetter haben keins.
  const original = !old ? null
    : old.originalFile ? { file: old.originalFile, mime: old.originalMime, name: old.originalName }
    : !old.sceneFile ? { file: old.file, mime: old.mime, name: old.name }
    : null;
  let position;
  if (old) {
    position = old.position;
    db.prepare("DELETE FROM images WHERE id = ?").run(old.id);
  } else {
    position = db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS p FROM images WHERE trip_id = ?").get(tripId).p;
  }
  const createdAt = input.createdAt ? normalizeCreatedAt(input.createdAt) : (old ? old.createdAt : nowIso());
  const id = makeId();
  // Erst die Dateien, dann der Datensatz - geht etwas schief, raeumt withSweep sie weg
  const { file, sceneFile } = storeImageFiles(id, mime, buf, scene);
  if (old) {
    db.prepare("UPDATE trips SET cover_image_id = ? WHERE id = ? AND cover_image_id = ?").run(id, tripId, old.id);
    replaceImageRefs(tripId, old.id, id);
  }
  db.prepare(
    `INSERT INTO images (id, trip_id, name, mime, bytes, file, scene_file, position, created_at, original_file, original_mime, original_name, station_id, folder_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(id, tripId, name, mime, buf.length, file, sceneFile, position, createdAt,
    original ? original.file : null, original ? original.mime : null, original ? original.name : null, folderId);
  return { id, name, mime, bytes: buf.length, createdAt, hasScene: !!scene, hasOriginal: !!original, folderId,
    originalName: original ? original.name : null, url: `api/images/${id}`, replaced: old ? old.id : null };
}

/** Ein Bild sofort endgueltig loeschen. */
function deleteImage(id) {
  return withSweep(() => transaction(() => {
    const row = db.prepare("SELECT trip_id AS tripId FROM images WHERE id = ?").get(id);
    if (!row) return false;
    db.prepare("DELETE FROM images WHERE id = ?").run(id);
    removeImageRefs(row.tripId, id);
    db.prepare("UPDATE trips SET updated_at = ? WHERE id = ?").run(nowIso(), row.tripId);
    return true;
  }));
}

/**
 * Bearbeitetes Foto auf sein Original zuruecksetzen: ein neuer Datensatz an
 * derselben Stelle (gleiche Erstellzeit) zeigt wieder auf die Originaldatei;
 * die bearbeitete Fassung samt Zeichenblatt-Inhalt entfaellt.
 */
function restoreOriginal(id) {
  return withSweep(() => transaction(() => {
    const row = db.prepare(`SELECT id, trip_id AS tripId, position, created_at AS createdAt,
                                   original_file AS file, original_mime AS mime, original_name AS name,
                                   folder_id AS folderId
                            FROM images WHERE id = ?`).get(id);
    if (!row) throw new HttpError(404, `Bild "${id}" nicht gefunden.`);
    if (!row.file) throw new HttpError(400, "Dieses Bild hat kein gespeichertes Original.");
    let bytes;
    try { bytes = fs.statSync(imageFilePath(row.file)).size; }
    catch { throw new HttpError(404, "Die Datei des Originalbildes fehlt auf dem Server."); }
    db.prepare("DELETE FROM images WHERE id = ?").run(row.id);
    const newId = makeId();
    db.prepare("UPDATE trips SET cover_image_id = ? WHERE id = ? AND cover_image_id = ?").run(newId, row.tripId, row.id);
    replaceImageRefs(row.tripId, row.id, newId);
    db.prepare(
      "INSERT INTO images (id, trip_id, name, mime, bytes, file, scene_file, position, created_at, station_id, folder_id) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?)"
    ).run(newId, row.tripId, row.name || "", row.mime, bytes, row.file, row.position, row.createdAt, row.folderId);
    db.prepare("UPDATE trips SET updated_at = ? WHERE id = ?").run(nowIso(), row.tripId);
    return { id: newId, name: row.name || "", mime: row.mime, bytes, createdAt: row.createdAt,
      hasScene: false, hasOriginal: false, folderId: row.folderId, url: `api/images/${newId}`, replaced: row.id };
  }));
}

/**
 * Reihenfolge der Bilder sofort speichern: die genannten ids in dieser
 * Reihenfolge vorne, alle anderen Bilder der Reise (z. B. gerade woanders
 * hochgeladen) behalten ihre Reihenfolge dahinter. Nichts wird geloescht.
 */
function setImageOrder(tripId, ids) {
  if (!Array.isArray(ids)) throw new HttpError(400, 'Feld "ids" muss eine Liste sein.');
  return transaction(() => {
    if (!db.prepare("SELECT 1 FROM trips WHERE id = ?").get(tripId)) {
      throw new HttpError(404, `Reise "${tripId}" nicht gefunden.`);
    }
    const current = db.prepare("SELECT id FROM images WHERE trip_id = ? ORDER BY position").all(tripId).map((r) => r.id);
    const known = new Set(current);
    const front = [...new Set(ids.map(String))].filter((id) => known.has(id));
    const frontSet = new Set(front);
    const order = [...front, ...current.filter((id) => !frontSet.has(id))];
    const update = db.prepare("UPDATE images SET position = ? WHERE id = ?");
    order.forEach((id, index) => update.run(index, id));
    db.prepare("UPDATE trips SET updated_at = ? WHERE id = ?").run(nowIso(), tripId);
    return order;
  });
}

function getImage(id) {
  return db.prepare("SELECT id, trip_id AS tripId, name, mime, bytes, file FROM images WHERE id = ?").get(id) || null;
}

/* --------------------------------------------------------------- Stand */

/** Vorschlaege fuer die Reiseart: die feste Liste plus alle schon benutzten. */
function listCategoryOptions() {
  const options = [...CATEGORY_OPTIONS];
  const known = new Set(options.map((c) => c.toLowerCase()));
  const used = db.prepare("SELECT DISTINCT name FROM trip_categories ORDER BY name COLLATE NOCASE").all();
  for (const { name } of used) {
    if (!known.has(name.toLowerCase())) {
      known.add(name.toLowerCase());
      options.push(name);
    }
  }
  return options;
}

function getStats() {
  const one = (sql) => db.prepare(sql).get().n;
  return {
    trips: one("SELECT COUNT(*) AS n FROM trips"),
    stations: one("SELECT COUNT(*) AS n FROM stations"),
    images: one("SELECT COUNT(*) AS n FROM images"),
    imageBytes: db.prepare("SELECT COALESCE(SUM(bytes), 0) AS n FROM images").get().n,
    accounts: one("SELECT COUNT(*) AS n FROM accounts"),
  };
}

/* ------------------------------------------------------------ Benutzer */

const ADMIN_ID = 0;
// Name des festen Admins - eine Aenderung hier benennt ihn beim naechsten Start um.
const ADMIN_USERNAME = "stefan";
const SESSION_DAYS = 30;
const SESSION_RENEW_DAYS = 15;
const MIN_PASSWORD_LENGTH = 8;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

/** Passwort-Hash im Format scrypt$N$r$p$salz$hash (beides Base64). */
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT_PARAMS);
  const { N, r, p } = SCRYPT_PARAMS;
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

function verifyPassword(password, stored) {
  const [kind, N, r, p, salt, hash] = String(stored).split("$");
  if (kind !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64");
  const actual = crypto.scryptSync(password, Buffer.from(salt, "base64"), expected.length, {
    N: Number(N), r: Number(r), p: Number(p),
  });
  return crypto.timingSafeEqual(actual, expected);
}

// Fuer unbekannte Benutzernamen wird trotzdem ein Hash geprueft, damit die
// Antwortzeit nicht verraet, ob es den Namen gibt.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString("hex"));

function normalizeUsername(value) {
  const name = text(value, "Benutzername", { max: 40, required: true });
  if (name.length < 2) throw new HttpError(400, "Der Benutzername braucht mindestens 2 Zeichen.");
  if (!/^[\p{L}\p{N}._ -]+$/u.test(name)) {
    throw new HttpError(400, "Der Benutzername darf nur Buchstaben, Ziffern, Leerzeichen sowie . _ - enthalten.");
  }
  return name;
}

function validatePassword(value) {
  const password = value == null ? "" : String(value);
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Das Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
  }
  if (password.length > 200) throw new HttpError(400, "Das Passwort ist zu lang (max. 200 Zeichen).");
  return password;
}

/** Rollen, die die Benutzerverwaltung vergeben darf - "admin" gibt es nur einmal, fest. */
/** Vom Admin eingerichtete Benutzer haben immer die Rolle Mutation ("rw"). */
function normalizeRole(value) {
  if (value == null || value === "" || value === "rw") return "rw";
  throw new HttpError(400, 'Benutzer haben die Rolle "Mutation" ("rw") - andere Rollen gibt es nicht mehr.');
}

function publicAccount(row) {
  return row ? { id: row.id, username: row.username, role: row.role } : null;
}

/* --------------------------------------------------------------- Rechte
   Rollen:
   - jeder (ohne Anmeldung, auch Konten mit der alten Rolle "r"): sieht nur
     freigegebene Reisen (Schalter gesetzt und Freigabedatum erreicht), nur ansehen
   - Mutation (Rolle "rw", vom Admin eingerichtet): sieht die eigenen Reisen
     und die freigegebenen anderer; erfasst und aendert nur eigene Reisen -
     vergangene nicht mehr
   Der Zeitraum (laufend/vergangen) macht eine Reise NICHT mehr sichtbar.
   Freigeben (trips.published, trips.publish_from) darf, wer die Reise bearbeiten darf.
   - admin (stefan, id 0): darf alles
   Zeitraum einer Reise (heute in TRAVELFY_TZ, Standard Europe/Zurich):
     zukuenftig = ohne Startdatum oder Start nach heute
     vergangen  = Ende (ohne Ende: Start) vor heute
     laufend    = dazwischen
   Die Ampel (rot/gruen) ist nur Anzeige - geprueft wird hier. */

const TIME_ZONE = process.env.TRAVELFY_TZ || "Europe/Zurich";

/** Heutiges Datum als JJJJ-MM-TT in der Zeitzone der Reisen. */
function today() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** "future" | "running" | "past" */
function tripPhase(startDate, endDate, day = today()) {
  if (!startDate || startDate > day) return "future";
  if ((endDate || startDate) < day) return "past";
  return "running";
}

const isAdmin = (account) => !!account && account.role === "admin";
const isMutation = (account) => !!account && account.role === "rw";

/** Darf Reisen erfassen (Admin, Mutation). */
function canWrite(account) {
  return isAdmin(account) || isMutation(account);
}

/** Freigegeben und Freigabedatum erreicht (leer = sofort) - dann sieht jeder die Reise. */
function isReleased(published, publishFrom, day = today()) {
  return !!published && (!publishFrom || publishFrom <= day);
}

/** SQL-Bedingung fuer die sichtbaren Reisen dieses Betrachters (null = alle). */
function visibilitySql(account) {
  if (isAdmin(account)) return null;
  const released = "(t.published = 1 AND (t.publish_from = '' OR t.publish_from <= ?))";
  if (isMutation(account)) return { sql: `(${released} OR t.created_by = ?)`, params: [today(), account.id] };
  return { sql: released, params: [today()] };
}

function mayView(account, createdBy, published, publishFrom) {
  return isAdmin(account) || isReleased(published, publishFrom) || (isMutation(account) && createdBy === account.id);
}

function mayEdit(account, createdBy, phase) {
  return isAdmin(account) || (isMutation(account) && createdBy === account.id && phase !== "past");
}

function tripRow(tripId) {
  return db.prepare("SELECT created_by AS createdBy, start_date AS startDate, end_date AS endDate, published, publish_from AS publishFrom FROM trips WHERE id = ?").get(tripId);
}

function canAccessTrip(account, tripId) {
  const row = tripRow(tripId);
  return !!row && mayView(account, row.createdBy, row.published, row.publishFrom);
}

function canEditTrip(account, tripId) {
  const row = tripRow(tripId);
  return !!row && mayEdit(account, row.createdBy, tripPhase(row.startDate, row.endDate));
}

function getAccount(id) {
  return publicAccount(db.prepare("SELECT id, username, role FROM accounts WHERE id = ?").get(Number(id)));
}

function ensureAdmin(initialPassword) {
  const existing = db.prepare("SELECT username FROM accounts WHERE id = ?").get(ADMIN_ID);
  if (existing) {
    if (existing.username !== ADMIN_USERNAME) {
      const clash = db.prepare("SELECT id FROM accounts WHERE username = ? AND id <> ?").get(ADMIN_USERNAME, ADMIN_ID);
      if (clash) throw new Error(`Admin-Name "${ADMIN_USERNAME}" ist schon an Benutzer ${clash.id} vergeben.`);
      db.prepare("UPDATE accounts SET username = ? WHERE id = ?").run(ADMIN_USERNAME, ADMIN_ID);
    }
    return null;
  }
  const password = initialPassword
    ? validatePassword(initialPassword)
    : crypto.randomBytes(12).toString("base64url");
  db.prepare("INSERT INTO accounts (id, username, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)")
    .run(ADMIN_ID, ADMIN_USERNAME, hashPassword(password), nowIso());
  return password;
}

function listAccounts() {
  return db.prepare(`
    SELECT a.id, a.username, a.role, a.created_at AS createdAt,
           (SELECT COUNT(*) FROM trips t WHERE t.created_by = a.id) AS tripCount
    FROM accounts a ORDER BY a.id = 0 DESC, a.username COLLATE NOCASE
  `).all();
}

function listUsernames() {
  return db.prepare("SELECT username FROM accounts ORDER BY id = 0 DESC, username COLLATE NOCASE")
    .all().map((r) => r.username);
}

function requireEditableAccount(id) {
  const account = getAccount(id);
  if (!account) throw new HttpError(404, "Benutzer nicht gefunden.");
  if (account.id === ADMIN_ID) {
    throw new HttpError(403, "Der Admin ist fest und kann nicht verändert oder gelöscht werden.");
  }
  return account;
}

function createAccount(input) {
  const username = normalizeUsername(input && input.username);
  const password = validatePassword(input && input.password);
  const role = normalizeRole(input && input.role);
  return transaction(() => {
    if (db.prepare("SELECT 1 FROM accounts WHERE username = ?").get(username)) {
      throw new HttpError(409, `Den Benutzernamen "${username}" gibt es schon.`);
    }
    const id = db.prepare("SELECT MAX(COALESCE(MAX(id), 0) + 1, 1) AS n FROM accounts").get().n;
    db.prepare("INSERT INTO accounts (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, username, hashPassword(password), role, nowIso());
    return getAccount(id);
  });
}

function updateAccountRole(id, role) {
  const account = requireEditableAccount(id);
  db.prepare("UPDATE accounts SET role = ? WHERE id = ?").run(normalizeRole(role), account.id);
  // Rechte geaendert: offene Sitzungen bekommen die neue Rolle beim naechsten Aufruf.
  return getAccount(account.id);
}

/** Loescht einen Benutzer samt allen seinen Reisen (Stationen und Bilder per CASCADE). */
function deleteAccount(id, actingId) {
  const account = requireEditableAccount(id);
  if (account.id === actingId) throw new HttpError(400, "Man kann sich nicht selbst löschen.");
  return withSweep(() => transaction(() => {
    const trips = db.prepare("DELETE FROM trips WHERE created_by = ?").run(account.id).changes;
    db.prepare("DELETE FROM accounts WHERE id = ?").run(account.id);
    return { deleted: account.username, deletedTrips: trips };
  }));
}

function authenticate(username, password) {
  const row = db.prepare("SELECT id, username, role, password_hash AS hash FROM accounts WHERE username = ?")
    .get(String(username || "").trim());
  const ok = verifyPassword(String(password || ""), row ? row.hash : DUMMY_HASH);
  return ok && row ? publicAccount(row) : null;
}

function setAccountPassword(id, adminId, adminPassword, newPassword) {
  const admin = db.prepare("SELECT password_hash AS hash FROM accounts WHERE id = ?").get(adminId);
  if (!admin || !verifyPassword(String(adminPassword || ""), admin.hash)) {
    throw new HttpError(400, "Dein Admin-Passwort stimmt nicht.");
  }
  const account = requireEditableAccount(id);
  db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?")
    .run(hashPassword(validatePassword(newPassword)), account.id);
  db.prepare("DELETE FROM account_sessions WHERE account_id = ?").run(account.id);
  return getAccount(account.id);
}

function changeOwnPassword(accountId, currentPassword, newPassword, keepTokenHash) {
  const row = db.prepare("SELECT password_hash AS hash FROM accounts WHERE id = ?").get(accountId);
  if (!row || !verifyPassword(String(currentPassword || ""), row.hash)) {
    throw new HttpError(400, "Das bisherige Passwort stimmt nicht.");
  }
  db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?")
    .run(hashPassword(validatePassword(newPassword)), accountId);
  db.prepare("DELETE FROM account_sessions WHERE account_id = ? AND token_hash <> ?")
    .run(accountId, keepTokenHash || "");
}

/* ------------------------------------------------------------ Sitzungen */

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function sessionExpiry() {
  return new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
}

function createSession(accountId) {
  const token = crypto.randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM account_sessions WHERE expires_at < ?").run(nowIso());
  db.prepare("INSERT INTO account_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(hashToken(token), accountId, nowIso(), sessionExpiry());
  return token;
}

function getSessionAccount(token) {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT s.expires_at AS expiresAt, a.id, a.username, a.role
    FROM account_sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.token_hash = ?
  `).get(tokenHash);
  if (!row) return null;
  const remaining = Date.parse(row.expiresAt) - Date.now();
  if (remaining <= 0) {
    db.prepare("DELETE FROM account_sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  if (remaining < SESSION_RENEW_DAYS * 86400000) {
    db.prepare("UPDATE account_sessions SET expires_at = ? WHERE token_hash = ?").run(sessionExpiry(), tokenHash);
  }
  return { ...publicAccount(row), tokenHash };
}

function deleteSession(token) {
  if (token) db.prepare("DELETE FROM account_sessions WHERE token_hash = ?").run(hashToken(token));
}

module.exports = {
  HttpError,
  SCHEMA_VERSION,
  APP_ID,
  CATEGORY_OPTIONS,
  MAX_IMAGE_BYTES,
  open,
  close,
  makeId,
  listTripsPage,
  listTripFilters,
  getTrip,
  createTrip,
  updateTrip,
  deleteTrip,
  addImage,
  deleteImage,
  addFolder,
  updateFolder,
  deleteFolder,
  folderTripId,
  setStationOrder,
  setFavorite,
  setCoverImage,
  addStation,
  deleteStation,
  stationTripId,
  setImageFolder,
  restoreOriginal,
  setImageOrder,
  getImage,
  imageFilePath,
  getImagesDir: () => imagesDir,
  getImageScene,
  listCategoryOptions,
  getStats,
  ADMIN_ID,
  ADMIN_USERNAME,
  SESSION_DAYS,
  canWrite,
  canAccessTrip,
  canEditTrip,
  mayEdit,
  tripPhase,
  today,
  getAccount,
  listAccounts,
  listUsernames,
  createAccount,
  updateAccountRole,
  deleteAccount,
  authenticate,
  changeOwnPassword,
  setAccountPassword,
  createSession,
  getSessionAccount,
  deleteSession,
};
