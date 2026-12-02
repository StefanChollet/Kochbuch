"use strict";

/* =========================================================================
   Detailseite einer Reise — anlegen (reise.html), ansehen und bearbeiten
   (reise.html?id=...). Aufbau wie das Kochbuch-Detail: Kopfdaten,
   Reiseart (hoechstens eine), Stationen als Liste, Bericht, Bilder.
   ========================================================================= */
const tripForm = document.getElementById("tripForm");
const detailHeading = document.getElementById("detailHeading");
const tripOwnerInfo = document.getElementById("tripOwnerInfo");
const tripNameInput = document.getElementById("tripName");
const tripShortDescInput = document.getElementById("tripShortDesc");
const tripDestinationInput = document.getElementById("tripDestination");
const tripStartDateInput = document.getElementById("tripStartDate");
const tripEndDateInput = document.getElementById("tripEndDate");
const tripPublishedInput = document.getElementById("tripPublished");
const tripPublishFromInput = document.getElementById("tripPublishFrom");
const categoryList = document.getElementById("categoryList");
const categoryEmptyState = document.getElementById("categoryEmptyState");
const categoryNameInput = document.getElementById("categoryNameInput");
const categoryOptionsList = document.getElementById("categoryOptionsList");
const categoryAddRow = document.getElementById("categoryAddRow");
const stationList = document.getElementById("stationList");
const stationNameInput = document.getElementById("stationNameInput");
const stationFromInput = document.getElementById("stationFromInput");
const stationToInput = document.getElementById("stationToInput");
const imageInput = document.getElementById("imageInput");
const imageListEl = document.getElementById("imageList");
const saveTripBtn = document.getElementById("saveTripBtn");
const deleteTripBtn = document.getElementById("deleteTripBtn");
const cancelBtn = document.getElementById("cancelBtn");

let tripId = new URLSearchParams(window.location.search).get("id") || "";   // neue Reise: wird beim ersten Bild angelegt
let readOnly = false;
let dirty = false;           // ungespeicherte Aenderungen -> Nachfrage beim Verlassen
let leaving = false;         // gewollter Seitenwechsel (nach Speichern/Loeschen)
let workingCategories = [];  // [{key, name}] - hoechstens ein Eintrag
let workingStations = [];    // Eintraege: [{key, id, kind, name, note, dateFrom, dateTo, report, mapData}] - id fehlt nur bei einer noch neuen Reise
let openStationKey = null;   // Station, deren Block gerade offen ist (hoechstens einer)
let workingImages = [];      // gespeichert: {key, id, name, url, stationKey, folderKey} | neu: {key, name, dataUrl, isNew, stationKey, folderKey}

/* ---- Kopfbereich: Titelbild bzw. Ferien-Illustration mit den Eckdaten ---- */
let coverImageId = null;      // gewaehltes Titelbild (Bild-id) oder null
let categoryOptions = [];     // Vorschlaege fuer die Reiseart (Kacheln)
const heroEls = {
  media: document.getElementById("tripHeroMedia"),
  title: document.getElementById("heroTitle"),
  desc: document.getElementById("heroDesc"),
  category: document.getElementById("heroCategory"),
  phase: document.getElementById("heroPhase"),
  dest: document.getElementById("heroDest"),
  arrive: document.getElementById("heroArrive"),
  depart: document.getElementById("heroDepart"),
  days: document.getElementById("heroDays"),
};

const parseDay = (iso) => { const [y, m, d] = String(iso).split("-").map(Number); return new Date(y, m - 1, d); };
const longDate = (iso) => parseDay(iso).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "long", year: "numeric" });
const shortDay = (date) => date.toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric" });

/** Zeitraum wie auf dem Server: geplant / laeuft / vergangen. */
function phaseOf(start, end){
  const t = todayIso();
  if(!start || start > t) return "future";
  if((end || start) < t) return "past";
  return "running";
}

/** Bild fuer den Kopfbereich: Titelbild, sonst erstes Bild, sonst Illustration. */
function heroImageUrl(category){
  const cover = coverImageId && workingImages.find(i => i.id === coverImageId);
  const first = cover || workingImages.find(i => i.url || i.dataUrl);
  return first ? (first.url || first.dataUrl) : Ferien.sceneUrl(category);
}

function renderHero(){
  const name = tripNameInput.value.trim();
  const category = workingCategories[0] ? workingCategories[0].name.trim() : "";
  const start = tripStartDateInput.value, end = tripEndDateInput.value;
  heroEls.title.textContent = name || (tripId ? "Ohne Titel" : "Neue Reise");
  const desc = tripShortDescInput.value.trim();
  heroEls.desc.textContent = desc;
  heroEls.desc.hidden = !desc;
  heroEls.category.textContent = category ? `${Ferien.emoji(category)} ${category}` : "";
  heroEls.category.hidden = !category;
  const phase = start ? phaseOf(start, end) : "";
  heroEls.phase.textContent = { running: "● läuft gerade", past: "vergangen", future: "geplant" }[phase] || "";
  heroEls.phase.className = `hero-chip hero-phase phase-${phase}`;
  heroEls.phase.hidden = !phase;
  renderPublish();
  const dest = tripDestinationInput.value.trim();
  heroEls.dest.textContent = dest ? `📍 ${dest}` : "";
  heroEls.dest.hidden = !dest;
  heroEls.arrive.textContent = start ? `🛬 Ankunft ${longDate(start)}` : "";
  heroEls.arrive.hidden = !start;
  heroEls.depart.textContent = end ? `🛫 Abflug ${longDate(end)}` : "";
  heroEls.depart.hidden = !end;
  const days = start && end && end >= start ? Math.round((parseDay(end) - parseDay(start)) / 86400000) + 1 : 0;
  heroEls.days.textContent = days ? `🗓 ${days} ${days === 1 ? "Tag" : "Tage"}` : "";
  heroEls.days.hidden = !days;
  const url = heroImageUrl(category);
  if(heroEls.media.dataset.url !== url){
    heroEls.media.dataset.url = url;
    heroEls.media.style.backgroundImage = `url("${url.replace(/"/g, "%22")}")`;
  }
  updateDaysButton();
  renderOverviews();
}

[tripNameInput, tripShortDescInput, tripDestinationInput, tripStartDateInput, tripEndDateInput]
  .forEach(input => input.addEventListener("input", renderHero));
tripPublishedInput.addEventListener("change", () => { dirty = true; renderHero(); });
tripPublishFromInput.addEventListener("input", renderHero);

/** Freigabe: Schild im Kopfbereich und Hinweis beim Schalter (sofort / ab Datum / nicht freigegeben). */
function renderPublish(){
  const on = tripPublishedInput.checked;
  const from = tripPublishFromInput.value;
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const pending = on && from && from > todayIso;
  const chip = document.getElementById("heroPublished");
  chip.hidden = !on;
  chip.textContent = pending ? `🕒 freigegeben ab ${formatDate(from)}` : "🌍 freigegeben";
  chip.classList.toggle("is-pending", !!pending);
  tripPublishFromInput.disabled = readOnly || !on;
  document.getElementById("publishHint").textContent = !on ? "Nicht freigegeben."
    : pending ? `Für alle sichtbar ab ${formatDate(from)} – bis dahin nur für dich und den Admin.`
    : "Für alle sichtbar – auch ohne Anmeldung.";
}

/** Reiseart-Kacheln mit Ferien-Symbol - ein Klick waehlt sie (hoechstens eine). */
function renderCategoryTiles(){
  const tiles = document.getElementById("categoryTiles");
  const current = workingCategories[0] ? workingCategories[0].name.trim().toLowerCase() : "";
  tiles.innerHTML = categoryOptions.map(c => `
    <button type="button" class="category-tile${c.toLowerCase() === current ? " is-selected" : ""}" data-category="${escapeHtml(c)}" aria-pressed="${c.toLowerCase() === current}">
      <span class="category-tile-emoji" aria-hidden="true">${Ferien.emoji(c)}</span><span>${escapeHtml(c)}</span>
    </button>`).join("");
}

document.getElementById("categoryTiles").addEventListener("click", (e) => {
  const tile = e.target.closest("button[data-category]");
  if(!tile || readOnly) return;
  const name = tile.dataset.category;
  const selected = workingCategories[0] && workingCategories[0].name.toLowerCase() === name.toLowerCase();
  workingCategories = selected ? [] : [{ key: makeId(), name }];
  dirty = true;
  renderCategoryList();
});

/* ---- Zurueck zur Uebersicht - immer die eigene Startseite ---- */
function backToOverview(){
  leaving = true;
  window.location.href = "./";
}

function confirmLeave(){
  return !dirty || readOnly || window.confirm("Es gibt ungespeicherte Änderungen. Trotzdem verlassen?");
}

document.getElementById("backBtn").addEventListener("click", () => { if(confirmLeave()) backToOverview(); });
cancelBtn.addEventListener("click", () => { if(confirmLeave()) backToOverview(); });

window.addEventListener("beforeunload", (e) => {
  if(dirty && !readOnly && !leaving){ e.preventDefault(); e.returnValue = ""; }
});
// Bild-Auswahl zaehlt nicht: Bilder werden sofort einzeln gespeichert.
tripForm.addEventListener("input", (e) => { if(!e.target.matches('input[type="file"]')) dirty = true; });

/* ---- Reiseart ---- */
function renderCategoryList(){
  renderCategoryTiles();
  renderHero();
  categoryEmptyState.hidden = workingCategories.length > 0;
  categoryAddRow.hidden = workingCategories.length > 0 || readOnly;
  categoryList.innerHTML = workingCategories.map(cat => `
    <li class="item-row" data-key="${cat.key}">
      <input type="text" class="category-edit-name" value="${escapeHtml(cat.name)}" maxlength="40" aria-label="Reiseart"${readOnly ? " disabled" : ""}>
      <button type="button" class="btn btn-icon" data-action="remove-category" aria-label="Reiseart entfernen">✕</button>
    </li>
  `).join("");
}

categoryList.addEventListener("input", (e) => {
  const row = e.target.closest("li.item-row");
  const cat = row && workingCategories.find(c => c.key === row.dataset.key);
  if(cat){ cat.name = e.target.value; renderCategoryTiles(); renderHero(); }
});

categoryList.addEventListener("click", (e) => {
  if(!e.target.closest('button[data-action="remove-category"]')) return;
  const row = e.target.closest("li.item-row");
  workingCategories = workingCategories.filter(c => c.key !== row.dataset.key);
  dirty = true;
  renderCategoryList();
  categoryNameInput.focus();
});

function takePendingCategory(){
  const name = categoryNameInput.value.trim();
  if(!name) return "";
  categoryNameInput.value = "";
  if(workingCategories.length === 0) workingCategories.push({ key: makeId(), name });
  dirty = true;
  renderCategoryList();
  return name;
}

document.getElementById("addCategoryBtn").addEventListener("click", takePendingCategory);
categoryNameInput.addEventListener("keydown", (e) => {
  if(e.key !== "Enter") return;
  e.preventDefault();
  takePendingCategory();
});

/* ---- Eintraege (Block "Stationen") ----
   Eine Liste von Eintraegen verschiedener Typen: Station, Reiseuebersicht
   (automatische Zusammenfassung), Reisebericht und Karte (OpenStreetMap mit
   Orten und Route). Ansehen: die ganze Zeile ist ein Link und oeffnet den
   Block des Eintrags. Bearbeiten: Ziehen oder ↑/↓ ordnet neu (sofort
   gespeichert), ☆ markiert den Favoriten (sofort) - er ist beim Oeffnen der
   Reise gleich offen. Immer nur ein Block ist offen.
   Jeder Block: Name, (von/bis), Text, Bilder mit Ordnern, Dia-Show.
   Anlegen, Entfernen, Reihenfolge, Favorit und Ordner gelten sofort; Name,
   Daten, Text und Karte werden mit "Speichern" gesichert. */
const KINDS = {
  station:  { icon: "📍", label: "Station",        textLabel: "Reisebericht / Notizen", placeholder: "Was war an diesem Ort besonders?" },
  overview: { icon: "🧭", label: "Reiseübersicht", textLabel: "Text zur Übersicht",     placeholder: "Ein paar Worte zur ganzen Reise …" },
  report:   { icon: "📝", label: "Reisebericht",   textLabel: "Reisebericht",           placeholder: "Unterkünfte, Erlebnisse, Tipps …" },
  map:      { icon: "🗺", label: "Karte",          textLabel: "Notizen zur Karte",      placeholder: "Was zeigt die Karte?" }
};
const kindOf = (st) => KINDS[st.kind] ? st.kind : "station";
const hasDates = (kind) => kind === "station" || kind === "report";
const stationByKey = (key) => workingStations.find(st => st.key === key) || null;
let workingFolders = [];      // [{key, id, stationKey, name}] - Bilder-Ordner je Eintrag bzw. allgemein (stationKey null)
let favoriteKey = null;       // Favorit (Eintrag-key) oder null
const maps = new Map();       // Eintrag-key -> Karte (karte.js)

const isoOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const fmtDate = (iso) => iso ? parseDay(iso).toLocaleDateString("de-CH", { day: "2-digit", month: "2-digit", year: "numeric" }) : "";
/** "13.12.2026" oder "13.12.2026 – 15.12.2026". */
function stationRange(st){
  if(!st.dateFrom) return "";
  return st.dateTo && st.dateTo !== st.dateFrom ? `${fmtDate(st.dateFrom)} – ${fmtDate(st.dateTo)}` : fmtDate(st.dateFrom);
}
const freshStation = (fields) => ({ key: makeId(), id: null, kind: "station", name: "", note: "", dateFrom: "", dateTo: "", report: "", mapData: null, ...fields });
const fromServer = (saved) => ({ key: saved.id, id: saved.id, kind: saved.kind || "station", name: saved.name, note: saved.note || "",
  dateFrom: saved.dateFrom || "", dateTo: saved.dateTo || "", report: saved.report || "", mapData: saved.mapData || null });
const entryCount = (key) => workingImages.filter(i => i.stationKey === key).length;

/** Bloecke aller Eintraege - sichtbar ist nur der geoeffnete. */
function renderStationList(){
  if(openStationKey && !stationByKey(openStationKey)) openStationKey = null;
  maps.forEach(m => m.destroy());
  maps.clear();
  const dis = readOnly ? " disabled" : "";
  stationList.innerHTML = workingStations.map((st, index) => {
    const kind = kindOf(st), K = KINDS[kind];
    return `
    <li class="station-card kind-${kind}" data-key="${escapeHtml(st.key)}" id="station-${escapeHtml(st.key)}" tabindex="-1"${st.key === openStationKey ? "" : " hidden"}>
      <div class="station-head">
        <span class="station-pos" aria-hidden="true">${index + 1}</span>
        <span class="station-kind" title="${K.label}" aria-label="${K.label}">${K.icon}</span>
        <input type="text" class="station-edit-name" value="${escapeHtml(st.name)}" maxlength="80" aria-label="Name von Eintrag ${index + 1}"${dis}>
        ${st.key === favoriteKey ? `<span class="station-fav-badge" title="Favorit – beim Öffnen der Reise gleich offen">★ Favorit</span>` : ""}
        <button type="button" class="btn btn-icon write-only" data-action="remove-station" aria-label="Eintrag ${index + 1} entfernen" title="Eintrag entfernen – seine Bilder kommen zu den allgemeinen Bildern">✕</button>
      </div>
      ${hasDates(kind) ? `
      <div class="station-dates">
        <label class="station-date"><span>von</span><input type="date" class="station-edit-from" value="${escapeHtml(st.dateFrom)}"${dis}></label>
        <label class="station-date"><span>bis</span><input type="date" class="station-edit-to" value="${escapeHtml(st.dateTo)}"${dis}></label>
        <input type="text" class="station-edit-note station-note" value="${escapeHtml(st.note)}" maxlength="60" aria-label="Notiz zu Eintrag ${index + 1}" placeholder="Notiz"${dis}${readOnly && !st.note ? " hidden" : ""}>
      </div>` : ""}
      ${kind === "overview" ? `<div class="overview-summary" data-overview="${escapeHtml(st.key)}"></div>` : ""}
      ${kind === "map" ? `<div class="station-map" data-map="${escapeHtml(st.key)}"></div>` : ""}
      <label class="station-report-label"${readOnly && !st.report ? " hidden" : ""}>
        <span>${K.textLabel}</span>
        <textarea class="station-report" rows="${kind === "report" ? 12 : 4}" maxlength="20000" placeholder="${K.placeholder}"${dis}>${escapeHtml(st.report || "")}</textarea>
      </label>
      <div class="image-area" data-station="${escapeHtml(st.key)}"></div>
      <div class="station-tools">
        <label class="btn btn-secondary btn-small write-only station-upload">📷 Bilder hochladen
          <input type="file" class="station-image-input" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" multiple hidden>
        </label>
        <button type="button" class="btn btn-secondary btn-small write-only" data-action="station-draw">🎨 Zeichnen</button>
        <button type="button" class="btn btn-secondary btn-small write-only" data-action="new-folder" data-station="${escapeHtml(st.key)}" title="Ordner für die Bilder dieses Eintrags anlegen">📁 Ordner</button>
        <button type="button" class="btn btn-secondary btn-small" data-action="station-slides" title="Bilder dieses Eintrags als Dia-Show">▶ Dia-Show</button>
        <button type="button" class="btn btn-ghost btn-small station-back" data-action="station-back" title="Block schliessen und zurück zur Liste – zur nächsten Dia-Show">↑ Zur Liste</button>
      </div>
    </li>`;
  }).join("");
  // Karten erst zeichnen, wenn die Bloecke im Dokument stehen
  workingStations.filter(st => kindOf(st) === "map").forEach(st => {
    const el = stationList.querySelector(`.station-map[data-map="${CSS.escape(st.key)}"]`);
    if(!el) return;
    maps.set(st.key, Karte.create(el, {
      data: st.mapData || {},
      editable: !readOnly,
      onChange: (data) => { st.mapData = data; dirty = true; renderStationIndex(); }
    }));
  });
  document.getElementById("allStationsSlideBtn").hidden = workingStations.length === 0;
  renderImageList();     // zeichnet auch die Liste und die Uebersicht
}

/** Spalten 3/4 eines Listeneintrags: von/bis bzw. Kurzinfo des Typs. */
function indexInfo(st){
  const kind = kindOf(st);
  if(hasDates(kind) && (kind === "station" || st.dateFrom)){
    return `<span class="station-index-date"><small>von</small> ${st.dateFrom ? fmtDate(st.dateFrom) : "–"}</span>
            <span class="station-index-date"><small>bis</small> ${st.dateTo ? fmtDate(st.dateTo) : "–"}</span>`;
  }
  const info = kind === "report" ? "ohne Datum" : kind === "map" ? `${(st.mapData?.places || []).length} Ort(e)${st.mapData?.route !== false && (st.mapData?.places || []).length > 1 ? " · Route" : ""}`
    : "Zusammenfassung der Reise";
  return `<span class="station-index-info">${KINDS[kind].label} · ${escapeHtml(info)}</span>`;
}

/** Liste der Eintraege. Ansehen: ganze Zeile klickbar. Bearbeiten: Ziehen, ↑/↓, Favorit, Öffnen. */
function renderStationIndex(){
  const list = document.getElementById("stationIndex");
  document.getElementById("stationIndexWrap").hidden = workingStations.length === 0 && readOnly;
  list.classList.toggle("is-editable", !readOnly);
  const hint = readOnly ? "." : ` – unten einen anlegen${tripStartDateInput.value && tripEndDateInput.value ? " oder für jeden Tag eine Station" : ""}.`;
  const last = workingStations.length - 1;
  list.innerHTML = workingStations.map((st, index) => {
    const kind = kindOf(st), K = KINDS[kind];
    const n = entryCount(st.key);
    const open = st.key === openStationKey;
    const fav = st.key === favoriteKey;
    const name = `<span class="station-index-name"><span class="station-kind" aria-hidden="true">${K.icon}</span>${escapeHtml(st.name || K.label)}</span>`;
    const count = `<span class="station-index-count" title="${n} Bild(er)">${n ? `📷 ${n}` : ""}</span>`;
    if(readOnly){
      return `
      <li class="station-index-item kind-${kind}${open ? " is-open" : ""}${fav ? " is-fav" : ""}">
        <button type="button" class="station-index-row" data-open="${escapeHtml(st.key)}" aria-expanded="${open}" aria-controls="station-${escapeHtml(st.key)}"
          title="${open ? "Block schliessen" : `${K.label} öffnen`}">
          <span class="station-pos" aria-hidden="true">${index + 1}</span>
          ${name}${indexInfo(st)}${count}
          <span class="station-index-fav" ${fav ? `title="Favorit"` : `aria-hidden="true"`}>${fav ? "★" : ""}</span>
          <span class="station-index-chevron" aria-hidden="true">${open ? "▾" : "▸"}</span>
        </button>
      </li>`;
    }
    return `
      <li class="station-index-item kind-${kind}${open ? " is-open" : ""}${fav ? " is-fav" : ""}" draggable="true" data-key="${escapeHtml(st.key)}">
        <span class="station-drag" aria-hidden="true" title="Ziehen zum Neu-Ordnen">⠿</span>
        <span class="station-pos" aria-hidden="true">${index + 1}</span>
        <span class="station-index-main">${name}<span class="station-index-sub">${indexInfo(st)}</span></span>${count}
        <button type="button" class="station-fav-btn${fav ? " is-on" : ""}" data-fav="${escapeHtml(st.key)}" aria-pressed="${fav}"
          title="${fav ? "Favorit entfernen" : "Als Favorit markieren – beim Öffnen der Reise gleich offen"}">${fav ? "★" : "☆"}</button>
        <span class="station-moves">
          <button type="button" class="btn btn-icon" data-move="-1" data-key="${escapeHtml(st.key)}" aria-label="Eintrag ${index + 1} nach oben"${index === 0 ? " disabled" : ""}>↑</button>
          <button type="button" class="btn btn-icon" data-move="1" data-key="${escapeHtml(st.key)}" aria-label="Eintrag ${index + 1} nach unten"${index === last ? " disabled" : ""}>↓</button>
        </span>
        <button type="button" class="btn btn-small station-open-btn ${open ? "btn-ghost" : "btn-secondary"}" data-open="${escapeHtml(st.key)}"
          aria-expanded="${open}" aria-controls="station-${escapeHtml(st.key)}">${open ? "Schliessen ✕" : "Öffnen ▸"}</button>
      </li>`;
  }).join("") || `<li class="empty-state empty-state-small">Noch keine Einträge${hint}</li>`;
  renderOverviews();
}

/** Reiseuebersicht: Eckdaten der Reise und alle Eintraege - automatisch. */
function renderOverviews(){
  const cards = stationList.querySelectorAll(".overview-summary");
  if(!cards.length) return;
  const start = tripStartDateInput.value, end = tripEndDateInput.value;
  const days = start && end && end >= start ? Math.round((parseDay(end) - parseDay(start)) / 86400000) + 1 : 0;
  const category = workingCategories[0] ? workingCategories[0].name : "";
  const facts = [
    tripDestinationInput.value.trim() ? `📍 ${escapeHtml(tripDestinationInput.value.trim())}` : "",
    start ? `🗓 ${escapeHtml(formatRange(start, end))}` : "",
    days ? `${days} ${days === 1 ? "Tag" : "Tage"}` : "",
    category ? `${Ferien.emoji(category)} ${escapeHtml(category)}` : "",
    `📷 ${workingImages.length} Bild(er)`
  ].filter(Boolean);
  cards.forEach(el => {
    const self = el.dataset.overview;
    const rows = workingStations.filter(st => st.key !== self).map(st => {
      const K = KINDS[kindOf(st)], n = entryCount(st.key);
      return `<li><button type="button" class="overview-entry" data-open-entry="${escapeHtml(st.key)}">
        <span class="station-kind" aria-hidden="true">${K.icon}</span>
        <span class="overview-entry-name">${escapeHtml(st.name || K.label)}</span>
        <span class="overview-entry-date">${escapeHtml(stationRange(st))}</span>
        <span class="overview-entry-count">${n ? `📷 ${n}` : ""}</span></button></li>`;
    }).join("");
    el.innerHTML = `
      <p class="overview-title">${escapeHtml(tripNameInput.value.trim() || "Reise")}</p>
      ${tripShortDescInput.value.trim() ? `<p class="overview-desc">${escapeHtml(tripShortDescInput.value.trim())}</p>` : ""}
      <ul class="overview-facts">${facts.map(f => `<li>${f}</li>`).join("")}</ul>
      ${rows ? `<ol class="overview-entries">${rows}</ol>` : `<p class="empty-state empty-state-small">Noch keine weiteren Einträge.</p>`}`;
  });
}

/** Block eines Eintrags oeffnen (ein anderer offener schliesst sich) bzw. mit null schliessen. */
function openStation(key, { focus = true } = {}){
  openStationKey = key;
  stationList.querySelectorAll("li.station-card").forEach(card => { card.hidden = card.dataset.key !== key; });
  renderStationIndex();
  if(key) maps.get(key)?.refresh();
  if(!key || !focus) return;
  const card = document.getElementById(`station-${key}`);
  if(!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "start" });
  card.focus({ preventScroll: true });
}

const stationIndexEl = document.getElementById("stationIndex");
stationIndexEl.addEventListener("click", (e) => {
  const fav = e.target.closest("button[data-fav]");
  if(fav){ toggleFavorite(fav.dataset.fav); return; }
  const mv = e.target.closest("button[data-move]");
  if(mv){ moveStation(mv.dataset.key, Number(mv.dataset.move)); return; }
  const btn = e.target.closest("button[data-open]");
  if(!btn) return;
  if(btn.dataset.open === openStationKey) backToPositions(stationByKey(openStationKey));
  else openStation(btn.dataset.open);
});

/* Eintraege neu ordnen: ↑/↓ oder Ziehen - sofort gespeichert */
function moveStation(key, delta){
  const i = workingStations.findIndex(st => st.key === key);
  const j = i + delta;
  if(i < 0 || j < 0 || j >= workingStations.length) return;
  const list = [...workingStations];
  [list[i], list[j]] = [list[j], list[i]];
  stationsReordered(list, key);
  stationIndexEl.querySelector(`button[data-move="${delta}"][data-key="${CSS.escape(key)}"]:not(:disabled)`)?.focus();
}

function stationsReordered(list, focusKey){
  workingStations = list;
  renderStationList();
  if(!tripId || workingStations.some(st => !st.id)){
    dirty = true;
    showStatus("Reihenfolge geändert – wird mit „Speichern“ gesichert.", "info");
    return;
  }
  const job = uploadQueue.then(async () => {
    try{
      await API.put(`/trips/${enc(tripId)}/station-order`, { ids: workingStations.map(st => st.id) });
      showStatus("Neue Reihenfolge ist gespeichert.", "success");
    }catch(err){
      showStatus(`Reihenfolge konnte nicht gespeichert werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
}

const ENTRY_DRAG = "application/x-travelfy-entry";
let entryDragKey = null;
stationIndexEl.addEventListener("dragstart", (e) => {
  const li = e.target.closest?.("li[data-key]");
  if(!li || readOnly) return;
  entryDragKey = li.dataset.key;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData(ENTRY_DRAG, entryDragKey);
  e.dataTransfer.setData("text/plain", "");
  requestAnimationFrame(() => li.classList.add("is-dragging"));
});
stationIndexEl.addEventListener("dragover", (e) => {
  if(!entryDragKey) return;
  const li = e.target.closest("li[data-key]");
  if(!li) return;
  e.preventDefault();
  const r = li.getBoundingClientRect();
  stationIndexEl.querySelectorAll(".is-drop-before, .is-drop-after").forEach(x => x.classList.remove("is-drop-before", "is-drop-after"));
  li.classList.add(e.clientY > r.top + r.height / 2 ? "is-drop-after" : "is-drop-before");
});
stationIndexEl.addEventListener("drop", (e) => {
  if(!entryDragKey) return;
  const li = e.target.closest("li[data-key]");
  if(!li) return;
  e.preventDefault();
  const after = li.classList.contains("is-drop-after");
  const moving = stationByKey(entryDragKey);
  const list = workingStations.filter(st => st !== moving);
  let to = list.findIndex(st => st.key === li.dataset.key);
  if(to < 0 || !moving) return;
  if(after) to++;
  list.splice(to, 0, moving);
  const changed = list.some((st, i) => st !== workingStations[i]);
  entryDragKey = null;
  if(changed) stationsReordered(list);
  else renderStationIndex();
});
stationIndexEl.addEventListener("dragend", () => {
  entryDragKey = null;
  stationIndexEl.querySelectorAll(".is-dragging, .is-drop-before, .is-drop-after").forEach(x => x.classList.remove("is-dragging", "is-drop-before", "is-drop-after"));
});

/** Favorit setzen/entfernen - sofort gespeichert. */
function toggleFavorite(key){
  const st = stationByKey(key);
  if(!st || readOnly) return;
  if(!tripId || !st.id){ showStatus("Bitte die Reise zuerst speichern – dann lässt sich ein Favorit markieren.", "info"); return; }
  const before = favoriteKey;
  favoriteKey = favoriteKey === key ? null : key;
  renderStationList();
  const job = uploadQueue.then(async () => {
    try{
      await API.put(`/trips/${enc(tripId)}/favorite`, { stationId: favoriteKey ? st.id : null });
      showStatus(favoriteKey ? `„${st.name}“ ist der Favorit – er ist beim Öffnen der Reise gleich offen.` : "Kein Favorit mehr.", "success");
    }catch(err){
      favoriteKey = before;
      renderStationList();
      showStatus(`Favorit konnte nicht gespeichert werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
}

/* Fuer jeden Tag von Ankunft bis Abflug eine Station ("Tag 1" ... von = bis = dieser Tag) */
const MAX_DAY_STATIONS = 60;
function tripDays(){
  const start = tripStartDateInput.value, end = tripEndDateInput.value;
  if(!start || !end || end < start) return [];
  const days = [];
  for(let d = parseDay(start); d <= parseDay(end) && days.length <= MAX_DAY_STATIONS; d.setDate(d.getDate() + 1)) days.push(new Date(d));
  return days;
}

/** Tage der Reise, die noch keine Station abdeckt. */
function missingDays(){
  const covered = (iso) => workingStations.some(st => kindOf(st) === "station" && st.dateFrom && st.dateFrom <= iso && iso <= (st.dateTo || st.dateFrom));
  return tripDays().map((d, i) => ({ kind: "station", name: `Tag ${i + 1}`, dateFrom: isoOf(d), dateTo: isoOf(d) })).filter(x => !covered(x.dateFrom));
}

function updateDaysButton(){
  const btn = document.getElementById("daysToStationsBtn");
  const days = tripDays();
  const missing = days.length && days.length <= MAX_DAY_STATIONS ? missingDays().length : 0;
  btn.hidden = readOnly || !missing;
  btn.textContent = missing === days.length ? `🗓 Für jeden Tag eine Station anlegen (${days.length})` : `🗓 Fehlende Tage als Stationen anlegen (${missing})`;
}

document.getElementById("daysToStationsBtn").addEventListener("click", async () => {
  if(readOnly) return;
  const missing = missingDays();
  if(!missing.length) return;
  const first = missing[0], last = missing[missing.length - 1];
  if(!window.confirm(`${missing.length} Station(en) anlegen – ${first.name} (${fmtDate(first.dateFrom)}) bis ${last.name} (${fmtDate(last.dateFrom)})?`)) return;
  const btn = document.getElementById("daysToStationsBtn");
  btn.disabled = true;
  for(const day of missing){
    if(tripId){
      try{
        workingStations.push(fromServer(await API.post(`/trips/${enc(tripId)}/stations`, day)));
      }catch(err){
        showStatus(`Station ${day.name} konnte nicht angelegt werden: ${err.message}`, "error");
        break;
      }
    }else{
      workingStations.push(freshStation(day));
      dirty = true;
    }
  }
  btn.disabled = false;
  renderStationList();
  showStatus(`${missing.length} Station(en) angelegt – mit „Öffnen“ in der Liste kommst du zu jedem Tag.`, "success");
});

stationList.addEventListener("input", (e) => {
  const st = stationByKey(e.target.closest("li.station-card")?.dataset.key);
  if(!st) return;
  const cl = e.target.classList;
  if(cl.contains("station-edit-name")) st.name = e.target.value;
  if(cl.contains("station-edit-note")) st.note = e.target.value;
  if(cl.contains("station-report")) st.report = e.target.value;
  if(cl.contains("station-edit-from")){
    st.dateFrom = e.target.value;
    // "bis" folgt, solange es leer ist oder davor laege
    if(st.dateFrom && (!st.dateTo || st.dateTo < st.dateFrom)){
      st.dateTo = st.dateFrom;
      e.target.closest("li.station-card").querySelector(".station-edit-to").value = st.dateTo;
    }
  }
  if(cl.contains("station-edit-to")) st.dateTo = e.target.value;
  if(cl.contains("station-edit-name") || cl.contains("station-edit-from") || cl.contains("station-edit-to")){ renderStationIndex(); updateDaysButton(); }
});

stationList.addEventListener("click", (e) => {
  const entry = e.target.closest("button[data-open-entry]");
  if(entry){ openStation(entry.dataset.openEntry); return; }
  const card = e.target.closest("li.station-card");
  const st = card && stationByKey(card.dataset.key);
  if(!st) return;
  if(e.target.closest('button[data-action="remove-station"]') && !readOnly) removeStation(st);
  else if(e.target.closest('button[data-action="station-draw"]') && !readOnly) drawNewImage(st.key, null);
  else if(e.target.closest('button[data-action="station-slides"]')) playStation(st);
  else if(e.target.closest('button[data-action="station-back"]')) backToPositions(st);
});

/** Block schliessen, zurueck zur Liste - die Zeile dieses Eintrags bekommt den Fokus. */
function backToPositions(st){
  openStation(null);
  const wrap = document.getElementById("stationIndexWrap");
  wrap.scrollIntoView({ behavior: "smooth", block: "start" });
  if(st) wrap.querySelector(`button[data-open="${CSS.escape(st.key)}"]`)?.focus({ preventScroll: true });
}

stationList.addEventListener("change", (e) => {
  if(!e.target.classList.contains("station-image-input")) return;
  addImageFiles(e.target.files, e.target.closest("li.station-card").dataset.key, null);
  e.target.value = "";
});

/** Eintrag entfernen: gespeicherte sofort (mit Rueckfrage), Bilder werden allgemein. */
function removeStation(st){
  const imgs = workingImages.filter(i => i.stationKey === st.key);
  const note = imgs.length ? `\nSeine ${imgs.length} Bild(er) kommen zu den allgemeinen Bildern.` : "";
  const toGeneral = () => {
    imgs.forEach(i => { i.stationKey = null; i.folderKey = null; });
    workingFolders = workingFolders.filter(f => f.stationKey !== st.key);
    if(favoriteKey === st.key) favoriteKey = null;
  };
  if(!st.id || !tripId){
    workingStations = workingStations.filter(x => x !== st);
    toGeneral();
    renderStationList();
    return;
  }
  if(!window.confirm(`„${st.name}“ entfernen?${note}`)) return;
  const job = uploadQueue.then(async () => {
    try{
      await API.del(`/stations/${enc(st.id)}`);
      workingStations = workingStations.filter(x => x !== st);
      toGeneral();
      renderStationList();
      showStatus(`„${st.name}“ entfernt.${imgs.length ? " Seine Bilder sind jetzt allgemeine Bilder." : ""}`, "success");
    }catch(err){
      showStatus(`Eintrag konnte nicht entfernt werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
}

/* Neuer Eintrag: Typ, Name, (von, bis) */
const stationKindInput = document.getElementById("stationKindInput");
function updateAddRow(){
  const dated = hasDates(stationKindInput.value);
  document.querySelectorAll(".station-add-date").forEach(el => { el.hidden = !dated; });
  stationNameInput.placeholder = `Name – z. B. ${{ station: "Florenz", overview: "Reiseübersicht", report: "Reisebericht", map: "Route durch die Toskana" }[stationKindInput.value]}`;
}
stationKindInput.addEventListener("change", updateAddRow);

/** Eingetippten Eintrag uebernehmen - bei einer gespeicherten Reise sofort auf dem Server.
    Ohne Namen bekommen Uebersicht, Bericht und Karte den Namen ihres Typs - aber nur mit
    "Hinzufügen" (explicit), nicht beim Speichern der Reise. */
async function takePendingStation(explicit = false){
  const kind = stationKindInput.value;
  const dated = hasDates(kind);
  const name = stationNameInput.value.trim() || (explicit && kind !== "station" ? KINDS[kind].label : "");
  const dateFrom = dated ? stationFromInput.value : "";
  const dateTo = dated ? (stationToInput.value || dateFrom) : "";
  if(!name) return "";
  if(dateFrom && dateTo < dateFrom){
    showStatus("Beim neuen Eintrag liegt „bis“ vor „von“.", "error");
    stationToInput.focus();
    return "";
  }
  const reset = (n, f, t) => { stationNameInput.value = n; stationFromInput.value = f; stationToInput.value = t; };
  reset("", "", "");
  let st;
  if(tripId){
    try{
      st = fromServer(await API.post(`/trips/${enc(tripId)}/stations`, { kind, name, dateFrom, dateTo }));
      showStatus(`${KINDS[kind].label} „${st.name}“ angelegt.`, "success");
    }catch(err){
      reset(name, dateFrom, dateTo);
      showStatus(`Eintrag konnte nicht angelegt werden: ${err.message}`, "error");
      return "";
    }
  }else{
    st = freshStation({ kind, name, dateFrom, dateTo });
    dirty = true;
  }
  workingStations.push(st);
  openStationKey = st.key;
  renderStationList();
  return name;
}

// "von" gewaehlt: "bis" schlaegt denselben Tag vor
stationFromInput.addEventListener("change", () => {
  if(stationFromInput.value && (!stationToInput.value || stationToInput.value < stationFromInput.value)) stationToInput.value = stationFromInput.value;
});
document.getElementById("addStationBtn").addEventListener("click", async () => {
  const kind = stationKindInput.value;
  if(!stationNameInput.value.trim() && kind === "station"){ stationNameInput.focus(); return; }
  if(await takePendingStation(true)) stationNameInput.focus();
});
[stationNameInput, stationFromInput, stationToInput].forEach(input => input.addEventListener("keydown", async (e) => {
  if(e.key !== "Enter") return;
  e.preventDefault();
  if(await takePendingStation(true)) stationNameInput.focus();
}));

/* ---- Bilder-Ordner (je Eintrag bzw. bei den allgemeinen Bildern) - sofort gespeichert ---- */
const folderByKey = (key) => workingFolders.find(f => f.key === key) || null;
const foldersOf = (sk) => workingFolders.filter(f => (f.stationKey || null) === (sk || null));
const closedFolders = new Set();     // zugeklappte Ordner (nur Anzeige)

async function createFolder(sk){
  if(readOnly) return;
  const st = sk ? stationByKey(sk) : null;
  if(!tripId || (st && !st.id)){ showStatus("Bitte die Reise zuerst speichern – dann lassen sich Ordner anlegen.", "info"); return; }
  const name = (window.prompt("Name des neuen Ordners:", "Neuer Ordner") || "").trim();
  if(!name) return;
  try{
    const saved = await API.post(`/trips/${enc(tripId)}/folders`, { stationId: st ? st.id : null, name });
    workingFolders.push({ key: saved.id, id: saved.id, stationKey: sk || null, name: saved.name });
    renderImageList();
    showStatus(`Ordner „${saved.name}“ angelegt – Bilder per Ziehen oder Menü ⋯ hineinlegen.`, "success");
  }catch(err){
    showStatus(`Ordner konnte nicht angelegt werden: ${err.message}`, "error");
  }
}

async function renameFolder(f){
  const name = (window.prompt("Neuer Name des Ordners:", f.name) || "").trim();
  if(!name || name === f.name) return;
  try{
    await API.put(`/folders/${enc(f.id)}`, { name });
    f.name = name;
    renderImageList();
    showStatus(`Ordner heisst jetzt „${name}“.`, "success");
  }catch(err){
    showStatus(`Ordner konnte nicht umbenannt werden: ${err.message}`, "error");
  }
}

async function removeFolder(f){
  const n = workingImages.filter(i => i.folderKey === f.key).length;
  if(!window.confirm(`Ordner „${f.name}“ entfernen?${n ? `\nSeine ${n} Bild(er) bleiben erhalten (ohne Ordner).` : ""}`)) return;
  try{
    await API.del(`/folders/${enc(f.id)}`);
    workingImages.forEach(i => { if(i.folderKey === f.key) i.folderKey = null; });
    workingFolders = workingFolders.filter(x => x !== f);
    renderImageList();
    showStatus(`Ordner „${f.name}“ entfernt.`, "success");
  }catch(err){
    showStatus(`Ordner konnte nicht entfernt werden: ${err.message}`, "error");
  }
}

tripForm.addEventListener("click", (e) => {
  const nf = e.target.closest('button[data-action="new-folder"]');
  if(nf){ createFolder(nf.dataset.station || null); return; }
  const head = e.target.closest(".image-folder");
  if(!head) return;
  const f = folderByKey(head.dataset.folderKey);
  if(!f) return;
  if(e.target.closest('[data-folder-action="toggle"]')){
    if(closedFolders.has(f.key)) closedFolders.delete(f.key); else closedFolders.add(f.key);
    renderImageGroup(f.stationKey);
  }else if(e.target.closest('[data-folder-action="slides"]')){
    const imgs = groupList(groupKey(f.stationKey, f.key));
    if(imgs.length) Diashow.open(imgs.map(toSlide));
    else showStatus(`Ordner „${f.name}“ ist leer.`, "info");
  }else if(e.target.closest('[data-folder-action="rename"]') && !readOnly) renameFolder(f);
  else if(e.target.closest('[data-folder-action="remove"]') && !readOnly) removeFolder(f);
});
tripForm.addEventListener("change", (e) => {
  if(!e.target.classList.contains("folder-image-input")) return;
  const f = folderByKey(e.target.dataset.folder);
  if(f) addImageFiles(e.target.files, f.stationKey, f.key);
  e.target.value = "";
});

/* ---- Bilder ---- */
/** Zeichenblatt mit gespeichertem Inhalt - laesst sich wieder bearbeiten. */
const isEditableDrawing = (img) => !!(img.scene || img.hasScene);

/* Bilder gehoeren zu einem Eintrag (stationKey) oder sind allgemein (null),
   innerhalb davon optional zu einem Ordner (folderKey). Eine "Gruppe" ist
   Eintrag + Ordner; die Reihenfolge innerhalb jeder Gruppe ist die
   Reihenfolge in workingImages. */
const imagesArea = tripForm;     // alle Bildlisten liegen im Formular (Ereignisse dort abfangen)
const groupKey = (sk, fk) => `${sk || ""}|${fk || ""}`;
const groupOf = (img) => groupKey(img.stationKey, img.folderKey);
const groupList = (g) => workingImages.filter(i => groupOf(i) === g);
/** Alle Bilder eines Eintrags (bzw. allgemein): ohne Ordner, dann Ordner fuer Ordner. */
const entryImages = (sk) => [...groupList(groupKey(sk, null)), ...foldersOf(sk).flatMap(f => groupList(groupKey(sk, f.key)))];

/** Neue Reihenfolge einer Gruppe in workingImages zurueckschreiben. */
function setGroupOrder(g, ordered){
  let k = 0;
  workingImages = workingImages.map(img => groupOf(img) === g ? ordered[k++] : img);
}

function imageAreaFor(sk){
  return sk ? stationList.querySelector(`.image-area[data-station="${CSS.escape(sk)}"]`) : imageListEl;
}

function renderImageList(focusKey){
  // Bild ohne (noch vorhandenen) Eintrag: allgemein; Ordner muss zum selben Eintrag gehoeren
  workingImages.forEach(img => {
    if(img.stationKey && !stationByKey(img.stationKey)) img.stationKey = null;
    const f = img.folderKey ? folderByKey(img.folderKey) : null;
    if(img.folderKey && (!f || (f.stationKey || null) !== (img.stationKey || null))) img.folderKey = null;
  });
  renderImageGroup(null);
  workingStations.forEach(st => renderImageGroup(st.key));
  renderStationIndex();
  renderHero();
  if(focusKey) imagesArea.querySelector(`.image-thumb[data-key="${CSS.escape(focusKey)}"]`)?.focus();
}

function thumbsHtml(group){
  const count = group.length;
  return group.map((img, i) => `
    <div class="image-thumb" data-key="${img.key}" tabindex="0" draggable="${readOnly ? "false" : "true"}"
         aria-label="Bild ${i + 1} von ${count}: ${escapeHtml(img.name)}"
         title="${readOnly ? "Doppelklick: vergrößern" : "Ziehen: neu anordnen oder in einen Ordner · Rechtsklick: Menü · Doppelklick: vergrößern"}">
      <img src="${escapeHtml(img.url || img.dataUrl)}" alt="${escapeHtml(img.name)}" loading="lazy" draggable="false">
      <button type="button" class="image-menu-btn" data-action="image-menu" aria-label="Menü für dieses Bild" aria-haspopup="menu">⋯</button>
      ${img.id && img.id === coverImageId ? `<span class="image-cover-badge" title="Titelbild der Reise">★ Titelbild</span>` : ""}
      <div class="image-actions">
        <button type="button" class="image-edit" data-action="edit-drawing" title="${isEditableDrawing(img) ? "Im Zeichenblatt mit allen Objekten weiter bearbeiten" : "Im Zeichenblatt bearbeiten – z. B. einen Titel einfügen. Das Original bleibt erhalten."}">✎ Bearbeiten</button>
        ${img.hasOriginal ? `<button type="button" class="image-restore" data-action="restore-original" title="Alle Bearbeitungen verwerfen und das Originalbild wiederherstellen">↺ Original</button>` : ""}
      </div>
      <button type="button" class="image-remove" data-action="remove-image" aria-label="Bild entfernen">✕</button>
      ${img.deleting ? `<span class="image-state is-saving" role="status">Löscht…</span>`
        : img.saving ? `<span class="image-state is-saving" role="status">Speichert…</span>`
        : img.isNew ? `<span class="image-state is-pending" title="Wird mit „Speichern“ in der Reise gesichert">nicht gespeichert</span>` : ""}
    </div>
  `).join("");
}

/** Bilder eines Eintrags (bzw. allgemein): zuerst die ohne Ordner, dann jeder Ordner aufklappbar. */
function renderImageGroup(sk){
  const area = imageAreaFor(sk);
  if(!area) return;
  const listCls = `image-list${sk ? " station-image-list" : ""}`;
  const root = groupList(groupKey(sk, null));
  const folders = foldersOf(sk);
  const emptyText = sk ? "Noch keine Bilder bei diesem Eintrag." : "";
  let html = `<div class="${listCls}" data-station="${escapeHtml(sk || "")}" data-folder="">${thumbsHtml(root)
    || (folders.length && !readOnly ? `<p class="empty-state empty-state-small">Bilder ohne Ordner – hierher ziehen.</p>` : (root.length || folders.length ? "" : (emptyText ? `<p class="empty-state empty-state-small">${emptyText}</p>` : "")))}</div>`;
  html += folders.map(f => {
    const imgs = groupList(groupKey(sk, f.key));
    if(readOnly && !imgs.length) return "";        // leere Ordner nur beim Bearbeiten
    const open = !closedFolders.has(f.key);
    return `
      <section class="image-folder${open ? "" : " is-closed"}" data-folder-key="${escapeHtml(f.key)}">
        <header class="image-folder-head">
          <button type="button" class="image-folder-toggle" data-folder-action="toggle" aria-expanded="${open}">
            <span aria-hidden="true">${open ? "📂" : "📁"}</span> ${escapeHtml(f.name)} <span class="image-folder-count">${imgs.length}</span>
          </button>
          <span class="image-folder-tools">
            <button type="button" class="btn btn-ghost btn-small" data-folder-action="slides" title="Bilder dieses Ordners als Dia-Show">▶</button>
            <label class="btn btn-ghost btn-small write-only" title="Bilder direkt in diesen Ordner hochladen">📷＋
              <input type="file" class="folder-image-input" data-folder="${escapeHtml(f.key)}" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" multiple hidden>
            </label>
            <button type="button" class="btn btn-ghost btn-small write-only" data-folder-action="rename" title="Ordner umbenennen">✎</button>
            <button type="button" class="btn btn-ghost btn-small write-only" data-folder-action="remove" title="Ordner entfernen – die Bilder bleiben erhalten">✕</button>
          </span>
        </header>
        <div class="${listCls}" data-station="${escapeHtml(sk || "")}" data-folder="${escapeHtml(f.key)}"${open ? "" : " hidden"}>${thumbsHtml(imgs)
          || `<p class="empty-state empty-state-small">Leer – Bilder hierher ziehen.</p>`}</div>
      </section>`;
  }).join("");
  area.innerHTML = html;
}

/** Zeitpunkt, zu dem ein gespeichertes Bild entstand: Erstellzeit oder Zeitstempel in der id. */
function imageTime(img){
  if(img.createdAt){ const t = Date.parse(img.createdAt); if(Number.isFinite(t)) return t; }
  if(img.id){ const t = parseInt(img.id.slice(0, -8), 36); if(Number.isFinite(t)) return t; }
  return null;
}

/* Zeichenblatt wieder bearbeiten: Inhalt laden, Zeichenblatt oeffnen, das
   Ergebnis ersetzt das bisherige Bild an derselben Stelle und behaelt
   seine Erstellzeit (Reihenfolge in der Dia-Show bleibt). */
imagesArea.addEventListener("click", async (e) => {
  const editBtn = e.target.closest('button[data-action="edit-drawing"]');
  if(!editBtn || readOnly) return;
  const key = editBtn.closest(".image-thumb").dataset.key;
  let original = workingImages.find(i => i.key === key);
  if(!original) return;
  editBtn.disabled = true;
  // Laeuft noch das Hochladen, erst abwarten - nur ein gespeichertes Foto behaelt sein Original
  if(original.saving) await uploadQueue;
  original = workingImages.find(i => i.key === key) || original;
  const isDrawing = isEditableDrawing(original);
  let scene = null, photo = null;
  const ok = await guard(async () => {
    if(isDrawing){
      scene = original.scene ? JSON.parse(original.scene) : await API.get(`/images/${enc(original.id)}/scene`);
    }else{
      // Foto: als Data-URL ins Zeichenblatt (so steckt es auch im gespeicherten Inhalt)
      photo = original.dataUrl || await blobToDataUrl(await (await fetch(original.url, { credentials: "same-origin" })).blob());
    }
  });
  editBtn.disabled = false;
  if(!ok || !(scene || photo)) return;
  const time = imageTime(original);
  Zeichnen.open(({ name, dataUrl, scene: newScene }) => {
    const idx = workingImages.findIndex(i => i.key === key);
    if(idx === -1) return;
    const entry = { key: makeId(), name, dataUrl, scene: newScene, isNew: true, stationKey: original.stationKey || null, folderKey: original.folderKey || null,
      createdAt: time ? new Date(time).toISOString() : undefined };
    workingImages[idx] = entry;
    renderImageList();
    // auf dem Server an derselben Stelle ersetzen; ein Foto behaelt dort sein Original
    storeImageNow(entry, original.id || null, isDrawing ? "Zeichenblatt" : "Bearbeitetes Foto");
  }, isDrawing ? { scene, name: original.name } : { photo, name: original.name });
});

function blobToDataUrl(blob){
  return new Promise((resolve, reject) => {
    if(!blob.type.startsWith("image/")) { reject(new Error("Das Bild konnte nicht geladen werden.")); return; }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Das Bild konnte nicht gelesen werden."));
    reader.readAsDataURL(blob);
  });
}

/* Original wiederherstellen: alle Bearbeitungen eines Fotos verwerfen (sofort, mit Rueckfrage). */
imagesArea.addEventListener("click", (e) => {
  if(!e.target.closest('button[data-action="restore-original"]') || readOnly) return;
  const key = e.target.closest(".image-thumb").dataset.key;
  const entry = workingImages.find(i => i.key === key);
  if(!entry || !entry.id || !entry.hasOriginal) return;
  if(!window.confirm(`Bearbeitungen an „${entry.name}“ verwerfen und das Originalbild${entry.originalName ? ` „${entry.originalName}“` : ""} wiederherstellen?`)) return;
  entry.saving = true;
  renderImageList();
  const job = uploadQueue.then(async () => {
    try{
      const restored = await API.post(`/images/${enc(entry.id)}/restore`, {});
      if(entry.id === coverImageId) coverImageId = restored.id;
      Object.assign(entry, { id: restored.id, url: restored.url, name: restored.name, createdAt: restored.createdAt,
        hasScene: false, hasOriginal: false, originalName: null, saving: false });
      delete entry.scene;
      renderImageList();
      showStatus(`Originalbild „${restored.name}“ ist wiederhergestellt.`, "success");
    }catch(err){
      console.error("Travelfy:", err);
      entry.saving = false;
      renderImageList();
      showStatus(`Original konnte nicht wiederhergestellt werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
});

/* Entfernen: gespeicherte Bilder werden sofort endgueltig geloescht (mit
   Rueckfrage); laeuft gerade noch ihr Upload, wird danach geloescht. */
imagesArea.addEventListener("click", (e) => {
  if(!e.target.closest('button[data-action="remove-image"]') || readOnly) return;
  const key = e.target.closest(".image-thumb").dataset.key;
  const entry = workingImages.find(i => i.key === key);
  if(!entry) return;
  const kind = isEditableDrawing(entry) ? "Zeichenblatt" : "Bild";
  const stored = entry.id || entry.saving;
  if(stored && !window.confirm(`${kind} „${entry.name}“ endgültig löschen?\nEs wird sofort aus der Datenbank entfernt.`)) return;
  if(!stored){
    // nur vorgemerkt, nie gespeichert: einfach weglassen
    workingImages = workingImages.filter(i => i !== entry);
    renderImageList();
    showStatus(`${kind} „${entry.name}“ entfernt.`, "success");
    return;
  }
  entry.deleting = true;
  renderImageList();
  const job = uploadQueue.then(async () => {
    try{
      if(entry.id) await API.del(`/images/${enc(entry.id)}`);
      workingImages = workingImages.filter(i => i !== entry);
      renderImageList();
      showStatus(`${kind} „${entry.name}“ ist endgültig gelöscht.`, "success");
    }catch(err){
      console.error("Travelfy:", err);
      entry.deleting = false;
      renderImageList();
      showStatus(`${kind} konnte nicht gelöscht werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
});

/* ---- Bilder sofort dauerhaft speichern ----
   Ein hochgeladenes Foto oder ein uebernommenes Zeichenblatt geht sofort an
   den Server (Datenbank auf trex) - nicht erst mit "Speichern" der Reise.
   Die Uploads laufen nacheinander (Warteschlange), damit die Reihenfolge
   stimmt und eine neue Reise nur einmal angelegt wird. Bei einer neuen Reise
   ohne Namen bleibt das Bild vorgemerkt, bis die Reise gespeichert wird. */
let uploadQueue = Promise.resolve();

function storeImageNow(entry, replaces, label = "Bild"){
  entry.saving = true;
  renderImageList();
  const job = uploadQueue.then(() => uploadImage(entry, replaces, label));
  uploadQueue = job.catch(() => {});
  return job;
}

async function uploadImage(entry, replaces, label){
  // Inzwischen entfernt? Dann nicht mehr speichern.
  if(!workingImages.includes(entry)) return;
  try{
    if(!tripId){
      const created = await createTripNow();
      if(!created){
        entry.saving = false;
        dirty = true;
        renderImageList();
        showStatus(`${label} vorgemerkt – bitte einen Reisenamen eingeben, dann wird es mit „Speichern“ dauerhaft gesichert.`, "info");
        return;
      }
      showStatus(`Die Reise „${created.name}“ wurde angelegt.`, "success");
      // Weitere vorgemerkte Bilder hinterher speichern
      workingImages.filter(i => i !== entry && i.isNew && !i.saving && i.dataUrl).forEach(i => storeImageNow(i, null, "Bild"));
    }
    const station = entry.stationKey ? stationByKey(entry.stationKey) : null;
    const saved = await API.post(`/trips/${enc(tripId)}/images`, {
      name: entry.name, dataUrl: entry.dataUrl, scene: entry.scene || undefined,
      createdAt: entry.createdAt || undefined, replaces: replaces || undefined,
      stationId: station && station.id ? station.id : null,
      folderId: entry.folderKey && folderByKey(entry.folderKey) ? folderByKey(entry.folderKey).id : null
    });
    if(replaces && replaces === coverImageId) coverImageId = saved.id;
    Object.assign(entry, { id: saved.id, url: saved.url, name: saved.name, hasScene: !!saved.hasScene,
      hasOriginal: !!saved.hasOriginal, originalName: saved.originalName || null,
      createdAt: saved.createdAt, isNew: false, saving: false });
    delete entry.dataUrl;
    delete entry.scene;
    renderImageList();
    showStatus(`${label} „${saved.name}“ ist dauerhaft gespeichert.`, "success");
  }catch(err){
    console.error("Travelfy:", err);
    entry.saving = false;
    dirty = true;          // bleibt vorgemerkt und geht mit "Speichern" mit
    renderImageList();
    showStatus(`${label} konnte nicht sofort gespeichert werden (${err.message}) – es wird mit „Speichern“ erneut versucht.`, "error");
  }
}

/**
 * Formularinhalt als Reise-Daten (fuer Speichern und das automatische Anlegen).
 * Bilder gehen nie mit - sie werden einzeln und sofort gespeichert; Speichern
 * loescht nie ein Bild. Stationen mit Kennung werden geaendert, neue angelegt.
 */
function tripPayload(){
  return {
    name: tripNameInput.value.trim(),
    shortDesc: tripShortDescInput.value.trim(),
    destination: tripDestinationInput.value.trim(),
    startDate: tripStartDateInput.value,
    endDate: tripEndDateInput.value,
    published: tripPublishedInput.checked,
    publishFrom: tripPublishedInput.checked ? tripPublishFromInput.value : "",
    categories: workingCategories.map(c => c.name),
    stations: workingStations.map(s => ({ id: s.id || undefined, kind: kindOf(s), name: s.name, note: s.note, dateFrom: s.dateFrom, dateTo: s.dateTo,
      report: s.report || "", mapData: kindOf(s) === "map" ? (maps.get(s.key)?.getData() || s.mapData || null) : null })),
  };
}

/**
 * Neue Reise anlegen (samt Stationen), sobald sie einen Namen hat - beim
 * ersten Bild oder mit "Speichern". Danach ist die Seite eine normale
 * Bearbeiten-Seite (Adresse mit ?id=). Ohne Namen: null.
 */
async function createTripNow(){
  if(!tripNameInput.value.trim()) return null;
  if(tripStartDateInput.value && tripEndDateInput.value && tripEndDateInput.value < tripStartDateInput.value) return null;
  const trip = await API.post("/trips", tripPayload());
  tripId = trip.id;
  loadedTrip = { ...trip, canEdit: true };    // selbst angelegt
  history.replaceState(null, "", `reise.html?id=${enc(trip.id)}`);
  // Stationen bekommen ihre Kennungen (gleiche Reihenfolge wie geschickt)
  workingStations.forEach((st, i) => { if(trip.stations[i]) st.id = trip.stations[i].id; });
  document.title = `Travelfy – ${trip.name}`;
  applyAccess();     // u.a. "Reise löschen" einblenden
  return trip;
}

const pendingImageReads = new Set();

/** Dateien einlesen und sofort speichern - in einen Eintrag (stationKey, sonst allgemein) und optional einen Ordner. */
function addImageFiles(files, stationKey, folderKey = null){
  Array.from(files || []).forEach(file => {
    const read = new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => {
        const entry = { key: makeId(), name: file.name, dataUrl: reader.result, isNew: true, stationKey: stationKey || null, folderKey: folderKey || null };
        workingImages.push(entry);
        renderImageList();
        storeImageNow(entry, null, "Foto");
        resolve();
      };
      reader.onerror = () => {
        showStatus(`Bild "${file.name}" konnte nicht gelesen werden.`, "error");
        resolve();
      };
      reader.readAsDataURL(file);
    });
    pendingImageReads.add(read);
    read.then(() => pendingImageReads.delete(read));
  });
}

imageInput.addEventListener("change", () => {
  addImageFiles(imageInput.files, null, null);
  imageInput.value = "";
});

/** Leeres Zeichenblatt - die fertige Zeichnung wird ein Bild der Station bzw. der Reise. */
function drawNewImage(stationKey, folderKey = null){
  Zeichnen.open(({ name, dataUrl, scene }) => {
    const entry = { key: makeId(), name, dataUrl, scene, isNew: true, stationKey: stationKey || null, folderKey: folderKey || null };
    workingImages.push(entry);
    renderImageList();
    storeImageNow(entry, null, "Zeichnung");
  });
}

document.getElementById("drawBtn").addEventListener("click", () => { if(!readOnly) drawNewImage(null, null); });

/* ---- Dia-Show: alle Bilder der Reise in der Reihenfolge des Blocks "Bilder" ----
   Wer chronologisch moechte, sortiert vorher per Kontextmenue "Älteste zuerst".
   Auch ungespeicherte Aenderungen der Reihenfolge gelten schon. */
const toSlide = (img) => ({ src: img.url || img.dataUrl, name: img.name });

/** Alle Bilder der Reise: allgemeine, dann Eintrag fuer Eintrag (jeweils Ordner fuer Ordner). */
function slideList(){
  return [...entryImages(null), ...workingStations.flatMap(st => entryImages(st.key))].map(toSlide);
}

/** Titelfolie eines Eintrags (Typ, Nummer, Name, von - bis, Notiz) als Bild. */
function stationTitleSlide(st){
  const index = workingStations.indexOf(st) + 1;
  const label = kindOf(st) === "station" ? `Station ${index}` : KINDS[kindOf(st)].label;
  const c = document.createElement("canvas");
  c.width = 1600; c.height = 1000;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 1600, 1000);
  grad.addColorStop(0, "#2d2915"); grad.addColorStop(1, "#5a4a12");
  g.fillStyle = grad; g.fillRect(0, 0, 1600, 1000);
  g.textAlign = "center";
  g.fillStyle = "#f5c518";
  g.font = "600 46px 'IBM Plex Sans', system-ui, sans-serif";
  g.fillText(label, 800, 400);
  g.fillStyle = "#ffffff";
  let size = 110;
  g.font = `700 ${size}px 'Source Serif 4', Georgia, serif`;
  while(g.measureText(st.name).width > 1400 && size > 40){ size -= 6; g.font = `700 ${size}px 'Source Serif 4', Georgia, serif`; }
  g.fillText(st.name, 800, 540);
  const sub = [stationRange(st), st.note].filter(Boolean).join(" · ");
  if(sub){
    g.fillStyle = "#e9ddaa";
    g.font = "400 48px 'IBM Plex Sans', system-ui, sans-serif";
    g.fillText(sub, 800, 640);
  }
  return { src: c.toDataURL("image/jpeg", 0.9), name: `${label}: ${st.name}` };
}

/** Dia-Show eines Eintrags: Titelfolie, dann seine Bilder (Ordner fuer Ordner). */
function playStation(st){
  const imgs = entryImages(st.key);
  if(!imgs.length){ showStatus(`„${st.name}“ hat noch keine Bilder.`, "info"); return; }
  Diashow.open([stationTitleSlide(st), ...imgs.map(toSlide)]);
}

/** Dia-Show aller Eintraege nacheinander, jeder mit seiner Titelfolie. */
function playAllStations(){
  const slides = workingStations.flatMap(st => {
    const imgs = entryImages(st.key);
    return imgs.length ? [stationTitleSlide(st), ...imgs.map(toSlide)] : [];
  });
  if(!slides.length){ showStatus("Die Einträge haben noch keine Bilder.", "info"); return; }
  Diashow.open(slides);
}

document.getElementById("slideBtn").addEventListener("click", () => Diashow.open(slideList()));
document.getElementById("allStationsSlideBtn").addEventListener("click", playAllStations);

/* ---- Lightbox ---- */
const imageLightbox = document.getElementById("imageLightbox");
const imageLightboxImg = document.getElementById("imageLightboxImg");

function closeImageLightbox(){
  imageLightbox.hidden = true;
  imageLightboxImg.src = "data:,";
}

function openImageLightbox(key){
  const img = workingImages.find(i => i.key === key);
  if(!img) return;
  imageLightboxImg.src = img.url || img.dataUrl;
  imageLightboxImg.alt = img.name;
  imageLightbox.hidden = false;
}

imagesArea.addEventListener("dblclick", (e) => {
  if(!e.target.closest(".image-thumb img")) return;
  openImageLightbox(e.target.closest(".image-thumb").dataset.key);
});
imageLightbox.addEventListener("click", closeImageLightbox);
document.getElementById("imageLightboxClose").addEventListener("click", (e) => { e.stopPropagation(); closeImageLightbox(); });
document.addEventListener("keydown", (e) => {
  if(e.key === "Escape" && !imageLightbox.hidden) closeImageLightbox();
});

/* ---- Bilder neu anordnen: Kontextmenue und Ziehen ----
   Die Reihenfolge der Liste ist die gespeicherte Reihenfolge (Spalte
   images.position); sie wird wie alles andere mit "Speichern" gesichert. */

/** Bild innerhalb seiner Gruppe (Station bzw. allgemein) an Platz `to` verschieben. */
function moveImage(key, to){
  const img = workingImages.find(i => i.key === key);
  if(!img) return;
  const group = groupList(groupOf(img));
  const from = group.indexOf(img);
  to = Math.max(0, Math.min(group.length - 1, to));
  if(to === from) return;
  group.splice(from, 1);
  group.splice(to, 0, img);
  setGroupOrder(groupOf(img), group);
  imagesReordered(key, `Bild an Platz ${to + 1} verschoben`);
}

/** Bild einem anderen Eintrag (oder allgemein) und/oder Ordner zuordnen - sofort; optional an Platz `index`. */
function moveImageToStation(key, stationKey, index = null, folderKey = null){
  const img = workingImages.find(i => i.key === key);
  const g = groupKey(stationKey, folderKey);
  if(!img || groupOf(img) === g) return;
  const target = stationKey ? stationByKey(stationKey) : null;
  const folder = folderKey ? folderByKey(folderKey) : null;
  img.stationKey = stationKey || null;
  img.folderKey = folder ? folder.key : null;
  // ans Ende der neuen Gruppe, dann ggf. an den gewuenschten Platz
  workingImages = [...workingImages.filter(i => i !== img), img];
  if(index !== null){
    const group = groupList(g).filter(i => i !== img);
    group.splice(Math.max(0, Math.min(group.length, index)), 0, img);
    setGroupOrder(g, group);
  }
  renderImageList(key);
  const where = (folder ? `Ordner „${folder.name}“` : "") + (folder && target ? " in " : "")
    + (target ? `„${target.name}“` : folder ? "" : "allgemeine Bilder");
  if(!img.id || !tripId){ showStatus(`Bild nach ${where} verschoben.`, "success"); return; }
  const job = uploadQueue.then(async () => {
    try{
      await API.put(`/images/${enc(img.id)}/station`, { stationId: target ? target.id : null, folderId: folder ? folder.id : null });
      showStatus(`Bild nach ${where} verschoben – gespeichert.`, "success");
    }catch(err){
      showStatus(`Bild konnte nicht verschoben werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
  if(index !== null) imagesReordered(key, `Bild nach ${where} verschoben`);
}

/** Bilder einer Gruppe sortieren. Ohne Zeit (noch nicht gespeichert) kommen ans Ende. */
function sortImages(mode, key){
  const sample = workingImages.find(i => i.key === key);
  const sk = sample ? groupOf(sample) : null;
  const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
  const groupNow = groupList(sk);
  const list = groupNow.map((img, pos) => ({ img, pos, t: imageTime(img) }));
  const byTime = (dir) => (a, b) => {
    if(a.t === null || b.t === null) return (a.t === null) - (b.t === null) || a.pos - b.pos;
    return dir * (a.t - b.t) || a.pos - b.pos;
  };
  const byName = (dir) => (a, b) => dir * collator.compare(a.img.name, b.img.name) || a.pos - b.pos;
  const sorters = {
    "time-asc": [byTime(1), "älteste zuerst"],
    "time-desc": [byTime(-1), "neueste zuerst"],
    "name-asc": [byName(1), "Name A–Z"],
    "name-desc": [byName(-1), "Name Z–A"]
  };
  const [cmp, label] = sorters[mode];
  const sorted = list.sort(cmp).map(x => x.img);
  const changed = sorted.some((img, i) => img !== groupNow[i]);
  setGroupOrder(sk, sorted);
  if(changed) imagesReordered(null, `Bilder sortiert (${label})`);
  else showStatus(`Die Bilder sind schon so sortiert (${label}).`, "info");
}

/* Neue Reihenfolge sofort speichern (gespeicherte Bilder; noch vorgemerkte
   kommen beim Hochladen hinten dazu). Bei einer neuen Reise ohne id gilt sie
   beim Anlegen. Mehrere schnelle Aenderungen: nur die letzte zaehlt. */
let orderSaveSeq = 0;
function imagesReordered(focusKey, message){
  renderImageList(focusKey);
  if(!tripId){
    showStatus(`${message}.`, "success");
    return;
  }
  const seq = ++orderSaveSeq;
  const job = uploadQueue.then(async () => {
    if(seq !== orderSaveSeq) return;     // inzwischen schon wieder geaendert
    try{
      await API.put(`/trips/${enc(tripId)}/image-order`, { ids: workingImages.filter(i => i.id).map(i => i.id) });
      showStatus(`${message} – Reihenfolge ist gespeichert.`, "success");
    }catch(err){
      console.error("Travelfy:", err);
      showStatus(`Reihenfolge konnte nicht gespeichert werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
}

/** Titelbild der Reise sofort setzen bzw. entfernen. */
function setCover(imageId){
  const before = coverImageId;
  coverImageId = imageId;
  renderImageList();
  const job = uploadQueue.then(async () => {
    try{
      await API.put(`/trips/${enc(tripId)}/cover`, { imageId });
      showStatus(imageId ? "Titelbild gesetzt – es erscheint oben im Kopfbereich." : "Titelbild entfernt – oben erscheint das erste Bild bzw. die Illustration.", "success");
    }catch(err){
      coverImageId = before;
      renderImageList();
      showStatus(`Titelbild konnte nicht gesetzt werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
}

/* Kontextmenue: Rechtsklick, Taste "Kontextmenü"/Umschalt+F10 oder Knopf "⋯" */
const imageMenu = document.createElement("div");
imageMenu.className = "image-context-menu";
imageMenu.setAttribute("role", "menu");
imageMenu.setAttribute("aria-label", "Bild");
imageMenu.hidden = true;
document.body.appendChild(imageMenu);
let imageMenuKey = null;

function openImageMenu(key, x, y){
  const img = workingImages.find(i => i.key === key);
  if(!img) return;
  const group = groupList(groupOf(img));
  const pos = group.indexOf(img);
  const last = group.length - 1;
  const item = (action, label, disabled = false) =>
    `<button type="button" role="menuitem" data-menu="${action}"${disabled ? " disabled" : ""}>${label}</button>`;
  const head = (label) => `<div class="image-context-head" role="presentation">${label}</div>`;
  let html = item("zoom", "🔍 Vergrössern");
  if(!readOnly){
    html += head("Neu anordnen")
      + item("first", "⇤ An den Anfang", pos === 0)
      + item("prev", "← Einen Platz nach vorne", pos === 0)
      + item("next", "→ Einen Platz nach hinten", pos === last)
      + item("last", "⇥ Ans Ende", pos === last)
      + head(img.folderKey ? "Bilder dieses Ordners sortieren" : img.stationKey ? "Bilder dieses Eintrags sortieren" : "Allgemeine Bilder sortieren")
      + item("time-asc", "Älteste zuerst", last < 1)
      + item("time-desc", "Neueste zuerst", last < 1)
      + item("name-asc", "Name A–Z", last < 1)
      + item("name-desc", "Name Z–A", last < 1)
      + (foldersOf(img.stationKey).length ? head("In Ordner legen")
        + (img.folderKey ? item(`move:${img.stationKey || ""}|`, "→ ohne Ordner") : "")
        + foldersOf(img.stationKey).filter(f => f.key !== img.folderKey)
            .map(f => item(`move:${img.stationKey || ""}|${f.key}`, `📁 ${escapeHtml(f.name)}`)).join("") : "")
      + (workingStations.length ? head("Zu anderem Eintrag")
        + (img.stationKey ? item("move:|", "→ Allgemeine Bilder") : "")
        + workingStations.filter(st => st.key !== img.stationKey)
            .map(st => item(`move:${st.key}|`, `→ ${KINDS[kindOf(st)].icon} ${workingStations.indexOf(st) + 1}: ${escapeHtml(st.name)}`)).join("") : "")
      + `<div class="image-context-sep" role="separator"></div>`
      + (img.id && tripId ? (img.id === coverImageId ? item("cover-off", "☆ Nicht mehr Titelbild") : item("cover", "★ Als Titelbild verwenden")) : "")
      + item("edit", isEditableDrawing(img) ? "✎ Im Zeichenblatt bearbeiten" : "✎ Im Zeichenblatt bearbeiten (Titel …)")
      + (img.hasOriginal && img.id ? item("restore", "↺ Originalbild wiederherstellen") : "")
      + item("remove", "✕ Bild entfernen");
  }
  imageMenu.innerHTML = html;
  imageMenuKey = key;
  imageMenu.hidden = false;
  // Im Fenster halten
  const w = imageMenu.offsetWidth, h = imageMenu.offsetHeight;
  imageMenu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - w - 4))}px`;
  imageMenu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - h - 4))}px`;
  imageMenu.querySelector("button:not(:disabled)")?.focus();
}

function closeImageMenu(refocus){
  if(imageMenu.hidden) return;
  imageMenu.hidden = true;
  const key = imageMenuKey;
  imageMenuKey = null;
  if(refocus && key) imagesArea.querySelector(`.image-thumb[data-key="${CSS.escape(key)}"]`)?.focus();
}

imagesArea.addEventListener("contextmenu", (e) => {
  const thumb = e.target.closest(".image-thumb");
  if(!thumb) return;
  e.preventDefault();
  // Mit der Tastatur geoeffnet (clientX/Y = 0): Menue am Bild ausrichten
  let x = e.clientX, y = e.clientY;
  if(!x && !y){ const r = thumb.getBoundingClientRect(); x = r.left + 12; y = r.top + 12; }
  openImageMenu(thumb.dataset.key, x, y);
});

imagesArea.addEventListener("click", (e) => {
  const btn = e.target.closest('button[data-action="image-menu"]');
  if(!btn) return;
  e.stopPropagation();
  const r = btn.getBoundingClientRect();
  openImageMenu(btn.closest(".image-thumb").dataset.key, r.left, r.bottom + 4);
});

imageMenu.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-menu]");
  if(!btn || btn.disabled) return;
  const key = imageMenuKey;
  const img = workingImages.find(i => i.key === key);
  const action = btn.dataset.menu;
  closeImageMenu(action === "zoom");
  if(!img) return;
  const group = groupList(groupOf(img));
  const pos = group.indexOf(img);
  if(action.startsWith("move:")){ const [sk, fk] = action.slice(5).split("|"); moveImageToStation(key, sk || null, null, fk || null); return; }
  if(action === "cover" || action === "cover-off"){ setCover(action === "cover" ? img.id : null); return; }
  switch(action){
    case "zoom": openImageLightbox(key); break;
    case "first": moveImage(key, 0); break;
    case "prev": moveImage(key, pos - 1); break;
    case "next": moveImage(key, pos + 1); break;
    case "last": moveImage(key, group.length - 1); break;
    case "edit": imagesArea.querySelector(`.image-thumb[data-key="${CSS.escape(key)}"] [data-action="edit-drawing"]`)?.click(); break;
    case "restore": imagesArea.querySelector(`.image-thumb[data-key="${CSS.escape(key)}"] [data-action="restore-original"]`)?.click(); break;
    case "remove": imagesArea.querySelector(`.image-thumb[data-key="${CSS.escape(key)}"] [data-action="remove-image"]`)?.click(); break;
    default: sortImages(action, key);
  }
});

imageMenu.addEventListener("keydown", (e) => {
  const items = [...imageMenu.querySelectorAll("button:not(:disabled)")];
  const i = items.indexOf(document.activeElement);
  if(e.key === "ArrowDown" || e.key === "ArrowUp"){
    e.preventDefault();
    const step = e.key === "ArrowDown" ? 1 : -1;
    items[(i + step + items.length) % items.length]?.focus();
  }else if(e.key === "Home"){ e.preventDefault(); items[0]?.focus(); }
  else if(e.key === "End"){ e.preventDefault(); items[items.length - 1]?.focus(); }
  else if(e.key === "Escape" || e.key === "Tab"){ e.preventDefault(); closeImageMenu(true); }
});

document.addEventListener("pointerdown", (e) => { if(!imageMenu.contains(e.target)) closeImageMenu(false); });
window.addEventListener("resize", () => closeImageMenu(false));
document.addEventListener("scroll", () => closeImageMenu(false), true);

/* Tastatur am Bild: Enter vergroessert, Alt+Pfeil verschiebt, Pos1/Ende mit Alt an Anfang/Ende */
imagesArea.addEventListener("keydown", (e) => {
  const thumb = e.target.closest(".image-thumb");
  if(!thumb || e.target !== thumb) return;
  const key = thumb.dataset.key;
  const img = workingImages.find(i => i.key === key);
  if(!img) return;
  const group = groupList(groupOf(img));
  const pos = group.indexOf(img);
  if(e.key === "Enter"){ e.preventDefault(); openImageLightbox(key); return; }
  if(readOnly || !e.altKey) return;
  const target = { ArrowLeft: pos - 1, ArrowUp: pos - 1, ArrowRight: pos + 1, ArrowDown: pos + 1, Home: 0, End: group.length - 1 }[e.key];
  if(target === undefined) return;
  e.preventDefault();
  moveImage(key, target);
});

/* Ziehen und Ablegen. Eigener Datentyp, damit Dateien von aussen nicht stoeren. */
const DRAG_TYPE = "application/x-travelfy-image";
let dragKey = null;

function clearDropMarks(){
  imagesArea.querySelectorAll(".is-drop-before, .is-drop-after, .is-drop-list").forEach(el => el.classList.remove("is-drop-before", "is-drop-after", "is-drop-list"));
}

/** Ziel-Liste unter dem Zeiger (allgemein oder eine Station). */
const dropListOf = (e) => e.target.closest?.(".image-list") || e.target.closest?.(".image-folder")?.querySelector(".image-list") || null;

/** Einfuegeplatz (Index in der Ziel-Liste ohne das gezogene Bild) und Markierung zum Zeiger. */
function dropTarget(e, listEl){
  const thumbs = [...listEl.querySelectorAll(".image-thumb")].filter(t => t.dataset.key !== dragKey);
  if(!thumbs.length) return { index: 0, thumb: null, after: false };
  // Naechstes Bild zum Zeiger; links/rechts der Mitte entscheidet vorher/nachher
  let best = null, bestDist = Infinity;
  for(const t of thumbs){
    const r = t.getBoundingClientRect();
    const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
    const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
    const d = dx * dx + dy * dy * 4;    // Zeile zaehlt mehr als Spalte
    if(d < bestDist){ bestDist = d; best = t; }
  }
  const r = best.getBoundingClientRect();
  const after = e.clientX > r.left + r.width / 2;
  return { index: thumbs.indexOf(best) + (after ? 1 : 0), thumb: best, after };
}

imagesArea.addEventListener("dragstart", (e) => {
  const thumb = e.target.closest?.(".image-thumb");
  if(!thumb || readOnly){ return; }
  dragKey = thumb.dataset.key;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData(DRAG_TYPE, dragKey);
  e.dataTransfer.setData("text/plain", "");
  closeImageMenu(false);
  // erst nach dem Erzeugen des Zieh-Bildes abdunkeln
  requestAnimationFrame(() => thumb.classList.add("is-dragging"));
});

imagesArea.addEventListener("dragover", (e) => {
  if(!dragKey || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
  e.preventDefault();
  const listEl = dropListOf(e);
  if(!listEl) return;
  e.dataTransfer.dropEffect = "move";
  const t = dropTarget(e, listEl);
  clearDropMarks();
  if(t.thumb) t.thumb.classList.add(t.after ? "is-drop-after" : "is-drop-before");
  else listEl.classList.add("is-drop-list");
});

imagesArea.addEventListener("dragleave", (e) => {
  if(!imagesArea.contains(e.relatedTarget)) clearDropMarks();
});

imagesArea.addEventListener("drop", (e) => {
  if(!dragKey || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
  const listEl = dropListOf(e);
  if(!listEl) return;
  e.preventDefault();
  const key = dragKey;
  const { index } = dropTarget(e, listEl);
  clearDropMarks();
  const targetStation = listEl.dataset.station || null;
  const targetFolder = listEl.dataset.folder || null;
  const img = workingImages.find(i => i.key === key);
  if(img && groupOf(img) !== groupKey(targetStation, targetFolder)) moveImageToStation(key, targetStation, listEl.hidden ? null : index, targetFolder);
  else moveImage(key, index);
});

imagesArea.addEventListener("dragend", () => {
  dragKey = null;
  clearDropMarks();
  imagesArea.querySelectorAll(".is-dragging").forEach(el => el.classList.remove("is-dragging"));
});

/* ---- Rechte: Rolle + Ampel ---- */
let loadedTrip = null;

/** Felder sperren oder freigeben - beim Laden und bei jedem Wechsel der Ampel. */
function applyAccess(){
  // Bearbeiten nur mit Ampel Gruen UND wenn der Server diese Reise freigibt
  // (eigene, nicht vergangene Reise bzw. Admin). Neue Reise: Erfassen-Recht.
  readOnly = !canWrite() || (!!loadedTrip && !loadedTrip.canEdit);
  document.body.classList.toggle("is-readonly", readOnly);
  tripForm.classList.toggle("is-readonly", readOnly);
  tripForm.querySelectorAll("input, textarea, select").forEach(el => { el.disabled = readOnly; });
  cancelBtn.textContent = readOnly ? "Schliessen" : "Abbrechen";
  saveTripBtn.hidden = readOnly;
  deleteTripBtn.hidden = readOnly || !loadedTrip;
  if(loadedTrip){
    const hint = !currentUser ? " – ohne Anmeldung: nur ansehen."
      : !loadedTrip.canEdit ? (loadedTrip.phase === "past" ? " – vergangene Reise: nur ansehen." : " – Reise eines anderen Benutzers: nur ansehen.")
      : viewOnly ? " – Ampel Rot: nur Sicht." : ".";
    tripOwnerInfo.textContent = `Erfasst von ${loadedTrip.createdByName || "unbekannt"}${hint}`;
    tripOwnerInfo.hidden = false;
  }
  renderCategoryList();
  updateAddRow();
  renderStationList();
  renderImageList();   // Ziehen/Menue folgen den Rechten
  closeImageMenu(false);
}

/* Ampel umgeschaltet. Auf Rot gehen ungespeicherte Aenderungen verloren -
   vorher nachfragen; eine neue Reise laesst sich bei Rot nicht anlegen. */
beforeViewModeChange = (nextViewOnly) => {
  if(!nextViewOnly || !dirty) return true;
  return window.confirm("Auf Rot (nur Sicht) schalten? Ungespeicherte Änderungen gehen verloren.");
};

document.addEventListener("travelfy:modus", () => {
  if(viewOnly && !tripId){ dirty = false; backToOverview(); return; }
  if(viewOnly && dirty){
    // Verworfene Aenderungen: gespeicherten Stand neu laden (Ampel bleibt Rot).
    dirty = false;
    leaving = true;
    window.location.reload();
    return;
  }
  applyAccess();
});

/* ---- Formular fuellen ---- */
function fillForm(trip, options){
  loadedTrip = trip;
  categoryOptionsList.innerHTML = options.map(c => `<option value="${escapeHtml(c)}"></option>`).join("");
  categoryOptions = options;

  if(trip){
    detailHeading.textContent = "Reise";
    document.title = `Travelfy – ${trip.name}`;
    coverImageId = trip.coverImageId || null;
    tripNameInput.value = trip.name;
    tripShortDescInput.value = trip.shortDesc || "";
    tripDestinationInput.value = trip.destination || "";
    tripStartDateInput.value = trip.startDate || "";
    tripEndDateInput.value = trip.endDate || "";
    tripPublishedInput.checked = !!trip.published;
    tripPublishFromInput.value = trip.publishFrom || "";
    workingCategories = (trip.categories || []).map(name => ({ key: makeId(), name }));
    workingStations = (trip.stations || []).map(fromServer);
    workingFolders = (trip.folders || []).map(f => ({ key: f.id, id: f.id, stationKey: f.stationId || null, name: f.name }));
    favoriteKey = trip.favoriteStationId || null;
    openStationKey = favoriteKey;          // Favorit ist beim Oeffnen gleich offen
    workingImages = (trip.images || []).map(i => ({ key: i.id, id: i.id, name: i.name, url: i.url, hasScene: !!i.hasScene,
      hasOriginal: !!i.hasOriginal, originalName: i.originalName || null, createdAt: i.createdAt || undefined,
      stationKey: i.stationId || null, folderKey: i.folderId || null }));
  }else{
    detailHeading.textContent = "Neue Reise";
    document.title = "Travelfy – Neue Reise";
  }
  applyAccess();
  renderImageList();
  dirty = false;
  if(!readOnly) tripNameInput.focus();
}

/* ---- Speichern ---- */
tripForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if(readOnly) return;
  if(!tripNameInput.value.trim()){
    showStatus("Bitte einen Reisenamen eingeben.", "error");
    tripNameInput.focus();
    return;
  }
  if((stationFromInput.value || stationToInput.value) && !stationNameInput.value.trim()){
    showStatus("Zum eingetippten Datum fehlt noch der Name des Eintrags.", "error");
    stationNameInput.focus();
    return;
  }
  const badStation = workingStations.find(st => st.dateFrom && st.dateTo && st.dateTo < st.dateFrom);
  if(badStation){
    showStatus(`Bei „${badStation.name}“ liegt „bis“ vor „von“.`, "error");
    openStation(badStation.key);
    return;
  }
  if(tripStartDateInput.value && tripEndDateInput.value && tripEndDateInput.value < tripStartDateInput.value){
    showStatus("Das Enddatum liegt vor dem Startdatum.", "error");
    tripEndDateInput.focus();
    return;
  }

  saveTripBtn.disabled = true;
  saveTripBtn.textContent = "Speichert…";
  // Eingetippt, aber noch nicht hinzugefuegt: trotzdem mitspeichern.
  takePendingCategory();
  await takePendingStation();
  await Promise.all(pendingImageReads);
  await uploadQueue;     // laufende Sofort-Speicherungen abwarten (sonst doppelt)

  const payload = tripPayload();
  const ok = await guard(async () => {
    if(!tripId) await createTripNow();          // neue Reise samt Stationen
    // noch vorgemerkte Bilder (z. B. nach einem Fehler) jetzt einzeln speichern
    workingImages.filter(i => i.isNew && !i.saving && i.dataUrl).forEach(i => storeImageNow(i, null, "Bild"));
    await uploadQueue;
    await API.put(`/trips/${enc(tripId)}`, tripPayload());
    if(workingImages.some(i => i.isNew)) throw new Error("Nicht alle Bilder konnten gespeichert werden – bitte erneut versuchen.");
  });
  if(ok){
    dirty = false;
    flashStatus(`Reise „${payload.name}" gespeichert.`);
    backToOverview();
    return;
  }
  saveTripBtn.disabled = false;
  saveTripBtn.textContent = "Speichern";
});

/* ---- Loeschen ---- */
deleteTripBtn.addEventListener("click", async () => {
  if(!tripId) return;
  if(!window.confirm(`Reise "${tripNameInput.value}" unwiderruflich löschen?`)) return;
  const ok = await guard(() => API.del(`/trips/${enc(tripId)}`));
  if(ok){
    dirty = false;
    flashStatus("Reise gelöscht.");
    backToOverview();
  }
});

/* =========================================================================
   Start
   ========================================================================= */
(async function init(){
  await loadUser();     // ohne Anmeldung: "jeder"
  // Neue Reise nur mit Schreibrecht und Ampel auf Gruen.
  if(!tripId && !canWrite()){ backToOverview(); return; }

  let trip = null;
  let state = { categoryOptions: [] };
  const ok = await guard(async () => {
    [trip, state] = await Promise.all([
      tripId ? API.get(`/trips/${enc(tripId)}`) : Promise.resolve(null),
      API.get("/state"),
    ]);
  });
  if(!ok) return;
  document.getElementById("appMain").hidden = false;
  fillForm(trip, state.categoryOptions);
})();
