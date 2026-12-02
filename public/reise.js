"use strict";

/* =========================================================================
   Detailseite einer Reise — anlegen (reise.html), ansehen und bearbeiten
   (reise.html?id=...). Aufbau wie das Kochbuch-Detail: Kopfdaten,
   Reiseart (hoechstens eine), Eintraege (Text-/Bildbloecke, Karte, Diashow)
   und die Bildverwaltung (nur beim Bearbeiten).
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
const deleteTripBtn = document.getElementById("deleteTripBtn");
const cancelBtn = document.getElementById("cancelBtn");

let tripId = new URLSearchParams(window.location.search).get("id") || "";   // neue Reise: wird beim ersten Bild angelegt
let readOnly = false;
let dirty = false;           // ungespeicherte Aenderungen -> Nachfrage beim Verlassen
let leaving = false;         // gewollter Seitenwechsel (nach Speichern/Loeschen)
let workingCategories = [];  // [{key, name}] - hoechstens ein Eintrag
let workingStations = [];    // Eintraege: [{key, id, kind, name, note, dateFrom, dateTo, mapData, blocks, show}] - id fehlt nur bei einer noch neuen Reise
let openStationKey = null;   // Station, deren Block gerade offen ist (hoechstens einer)
let workingImages = [];      // Bildverwaltung - gespeichert: {key, id, name, url, folderKey} | neu: {key, name, dataUrl, isNew, folderKey}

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
tripPublishedInput.addEventListener("change", () => { setDirty(true); renderHero(); });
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
  setDirty(true);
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
tripForm.addEventListener("input", (e) => { if(!e.target.matches('input[type="file"]')) setDirty(true); });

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
  setDirty(true);
  renderCategoryList();
  categoryNameInput.focus();
});

function takePendingCategory(){
  const name = categoryNameInput.value.trim();
  if(!name) return "";
  categoryNameInput.value = "";
  if(workingCategories.length === 0) workingCategories.push({ key: makeId(), name });
  setDirty(true);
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
   (automatische Zusammenfassung), Reisebericht, Karte (OpenStreetMap mit
   Orten und Route) und Diashow. Ansehen: die ganze Zeile ist ein Link und
   oeffnet den Block des Eintrags. Bearbeiten: Ziehen oder ↑/↓ ordnet neu
   (sofort gespeichert), ☆ markiert den Favoriten (sofort) - er ist beim
   Oeffnen der Reise gleich offen. Immer nur ein Block ist offen.
   Inhalt eines Eintrags: Text- und Bildbloecke (Bilder aus der
   Bildverwaltung, links/rechts mit Textumfluss oder ganze Breite).
   Eine Diashow besteht aus ausgewaehlten Bildern mit Uebergang.
   Anlegen, Entfernen, Reihenfolge und Favorit gelten sofort; alles andere
   sichert "Speichern" - der Knopf steht in jedem Block. */
const KINDS = {
  station:   { icon: "📍", label: "Station",        hint: "Was war an diesem Ort besonders?" },
  overview:  { icon: "🧭", label: "Reiseübersicht", hint: "Ein paar Worte zur ganzen Reise …" },
  report:    { icon: "📝", label: "Reisebericht",   hint: "Unterkünfte, Erlebnisse, Tipps …" },
  map:       { icon: "🗺", label: "Karte",          hint: "Was zeigt die Karte?" },
  slideshow: { icon: "🎞", label: "Diashow",        hint: "" }
};
const kindOf = (st) => KINDS[st.kind] ? st.kind : "station";
const hasDates = (kind) => kind === "station" || kind === "report";
const stationByKey = (key) => workingStations.find(st => st.key === key) || null;
let workingFolders = [];      // Ordner der Bildverwaltung: [{key, id, parentKey, name}]
let favoriteKey = null;       // Favorit (Eintrag-key) oder null
const maps = new Map();       // Eintrag-key -> Karte (karte.js)

const EFFECTS = { fade: "Überblenden", slide: "Schieben", zoom: "Zoomen", none: "Ohne Übergang" };
const ALIGNS = { right: "Rechts, Text umfliesst", left: "Links, Text umfliesst", full: "Ganze Breite" };
const defaultShow = () => ({ effect: "fade", duration: 6, transition: 1.5, slides: [] });

const isoOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const fmtDate = (iso) => iso ? parseDay(iso).toLocaleDateString("de-CH", { day: "2-digit", month: "2-digit", year: "numeric" }) : "";
/** "13.12.2026" oder "13.12.2026 – 15.12.2026". */
function stationRange(st){
  if(!st.dateFrom) return "";
  return st.dateTo && st.dateTo !== st.dateFrom ? `${fmtDate(st.dateFrom)} – ${fmtDate(st.dateTo)}` : fmtDate(st.dateFrom);
}
const blockFrom = (b) => b.type === "image"
  ? { key: makeId(), type: "image", imageKey: b.imageId, align: ALIGNS[b.align] ? b.align : "full", caption: b.caption || "" }
  : { key: makeId(), type: "text", text: b.text || "" };
function showFrom(s){
  const d = defaultShow();
  if(!s) return d;
  const num = (v, def) => Number.isFinite(Number(v)) ? Number(v) : def;
  return { effect: EFFECTS[s.effect] ? s.effect : d.effect, duration: num(s.duration, d.duration), transition: num(s.transition, d.transition),
    slides: (s.slides || []).map(sl => ({ key: makeId(), imageKey: sl.imageId, effect: EFFECTS[sl.effect] ? sl.effect : "" })) };
}
const freshStation = (fields) => ({ key: makeId(), id: null, kind: "station", name: "", note: "", dateFrom: "", dateTo: "", mapData: null, blocks: [], show: defaultShow(), ...fields });
const fromServer = (saved) => ({ key: saved.id, id: saved.id, kind: saved.kind || "station", name: saved.name, note: saved.note || "",
  dateFrom: saved.dateFrom || "", dateTo: saved.dateTo || "", mapData: saved.mapData || null,
  blocks: (saved.blocks || []).map(blockFrom), show: showFrom(saved.slides) });
const imageByKey = (key) => workingImages.find(i => i.key === key) || null;
const imgSrc = (img) => img ? (img.url || img.dataUrl || "") : "";
/** Bilder, die ein Eintrag zeigt: Bildbloecke bzw. Bilder der Diashow. */
function entryImageKeys(st){
  const keys = kindOf(st) === "slideshow" ? st.show.slides.map(s => s.imageKey) : st.blocks.filter(b => b.type === "image").map(b => b.imageKey);
  return keys.filter(k => imageByKey(k));
}
const entryCount = (key) => { const st = stationByKey(key); return st ? entryImageKeys(st).length : 0; };
/** Eintraege, die ein Bild verwenden. */
const usageOf = (imageKey) => workingStations.filter(st => entryImageKeys(st).includes(imageKey));

/** Bloecke aller Eintraege - sichtbar ist nur der geoeffnete. */
function renderStationList(){
  if(openStationKey && !stationByKey(openStationKey)) openStationKey = null;
  maps.forEach(m => m.destroy());
  maps.clear();
  const dis = readOnly ? " disabled" : "";
  stationList.innerHTML = workingStations.map((st, index) => {
    const kind = kindOf(st), K = KINDS[kind];
    const key = escapeHtml(st.key);
    return `
    <li class="station-card kind-${kind}" data-key="${key}" id="station-${key}" tabindex="-1"${st.key === openStationKey ? "" : " hidden"}>
      <div class="station-head">
        <span class="station-pos" aria-hidden="true">${index + 1}</span>
        <span class="station-kind" title="${K.label}" aria-label="${K.label}">${K.icon}</span>
        <input type="text" class="station-edit-name" value="${escapeHtml(st.name)}" maxlength="80" aria-label="Name von Eintrag ${index + 1}"${dis}>
        ${st.key === favoriteKey ? `<span class="station-fav-badge" title="Favorit – beim Öffnen der Reise gleich offen">★ Favorit</span>` : ""}
        <button type="button" class="btn btn-icon write-only" data-action="remove-station" aria-label="Eintrag ${index + 1} entfernen" title="Eintrag entfernen – die Bilder bleiben in der Bildverwaltung">✕</button>
      </div>
      ${hasDates(kind) ? `
      <div class="station-dates">
        <label class="station-date"><span>von</span><input type="date" class="station-edit-from" value="${escapeHtml(st.dateFrom)}"${dis}></label>
        <label class="station-date"><span>bis</span><input type="date" class="station-edit-to" value="${escapeHtml(st.dateTo)}"${dis}></label>
        <input type="text" class="station-edit-note station-note" value="${escapeHtml(st.note)}" maxlength="60" aria-label="Notiz zu Eintrag ${index + 1}" placeholder="Notiz"${dis}${readOnly && !st.note ? " hidden" : ""}>
      </div>` : ""}
      ${kind === "overview" ? `<div class="overview-summary" data-overview="${key}"></div>` : ""}
      ${kind === "map" ? `<div class="station-map" data-map="${key}"></div>` : ""}
      ${kind === "slideshow" ? `<div class="show-area" data-show="${key}"></div>` : `<div class="entry-blocks" data-blocks="${key}"></div>`}
      <div class="entry-preview" data-preview="${key}" hidden></div>
      <div class="station-tools">
        <button type="button" class="btn btn-primary btn-small write-only" data-action="save" data-save data-label="💾 Speichern" title="Ganze Reise speichern – du bleibst hier">💾 Speichern</button>
        ${kind !== "slideshow" ? `<button type="button" class="btn btn-ghost btn-small write-only" data-action="preview" aria-pressed="false" title="So sieht der Inhalt beim Ansehen aus">👁 Vorschau</button>` : ""}
        <button type="button" class="btn btn-ghost btn-small station-back" data-action="station-back" title="Block schliessen und zurück zur Liste">↑ Zur Liste</button>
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
      onChange: (data) => { st.mapData = data; setDirty(true); renderStationIndex(); }
    }));
  });
  workingStations.forEach(renderEntryContent);
  renderStationIndex();
  renderHero();
}

/* ---- Inhalt: Text- und Bildbloecke ---- */
/** Text in Absaetze (Leerzeile) und Zeilenumbrueche. */
function textHtml(t){
  return String(t || "").split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
    .map(p => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");
}

/** Ansicht: Absaetze und Bilder - links/rechts umflossen oder ganze Breite. */
function blocksViewHtml(blocks){
  const html = blocks.map(b => {
    if(b.type === "text") return textHtml(b.text);
    const img = imageByKey(b.imageKey);
    if(!img) return "";
    return `<figure class="entry-figure align-${b.align}">
      <img src="${escapeHtml(imgSrc(img))}" alt="${escapeHtml(b.caption || img.name)}" loading="lazy" data-zoom="${escapeHtml(img.key)}" title="Klick: vergrössern">
      ${b.caption ? `<figcaption>${escapeHtml(b.caption)}</figcaption>` : ""}</figure>`;
  }).join("");
  return html ? `<div class="entry-content">${html}<div class="entry-clear"></div></div>` : "";
}

function blocksEditHtml(st){
  const n = st.blocks.length;
  const tools = (i) => `
    <div class="block-tools">
      <button type="button" class="btn btn-ghost btn-small" data-block-add="text" title="Textabschnitt darunter einfügen">＋ Text</button>
      <button type="button" class="btn btn-ghost btn-small" data-block-add="image" title="Bild aus der Bildverwaltung darunter einfügen">＋ Bild</button>
      <span class="block-tools-gap"></span>
      <button type="button" class="btn btn-icon" data-block-move="-1" aria-label="Block ${i + 1} nach oben"${i === 0 ? " disabled" : ""}>↑</button>
      <button type="button" class="btn btn-icon" data-block-move="1" aria-label="Block ${i + 1} nach unten"${i === n - 1 ? " disabled" : ""}>↓</button>
      <button type="button" class="btn btn-icon" data-block-remove aria-label="Block ${i + 1} entfernen">✕</button>
    </div>`;
  const items = st.blocks.map((b, i) => {
    if(b.type === "text"){
      const rows = Math.min(18, Math.max(3, (b.text.match(/\n/g) || []).length + 2));
      return `
      <li class="block block-text" data-block="${b.key}">
        <textarea class="block-text-input" rows="${rows}" maxlength="20000" placeholder="${escapeHtml(i === 0 && KINDS[kindOf(st)].hint ? KINDS[kindOf(st)].hint : "Text … (Leerzeile = neuer Absatz)")}" aria-label="Textabschnitt ${i + 1}">${escapeHtml(b.text)}</textarea>
        ${tools(i)}
      </li>`;
    }
    const img = imageByKey(b.imageKey);
    return `
      <li class="block block-image align-${b.align}" data-block="${b.key}">
        <div class="block-image-main">
          <button type="button" class="block-image-pick" data-block-action="replace" title="Anderes Bild aus der Bildverwaltung wählen">
            ${img ? `<img src="${escapeHtml(imgSrc(img))}" alt="${escapeHtml(img.name)}" loading="lazy">` : `<span class="block-image-missing">Bild fehlt</span>`}
          </button>
          <div class="block-image-opts">
            <label class="block-field"><span>Position</span>
              <select class="block-align">${Object.entries(ALIGNS).map(([v, l]) => `<option value="${v}"${v === b.align ? " selected" : ""}>${l}</option>`).join("")}</select>
            </label>
            <label class="block-field"><span>Bildlegende</span>
              <input type="text" class="block-caption" value="${escapeHtml(b.caption)}" maxlength="200" placeholder="optional">
            </label>
            <small class="block-image-name">${img ? escapeHtml(img.name) : ""}</small>
          </div>
        </div>
        ${tools(i)}
      </li>`;
  }).join("");
  return `
    <ol class="block-list">${items}</ol>
    <div class="block-add">
      <button type="button" class="btn btn-secondary btn-small" data-block-add="text" data-block-end>＋ Textabschnitt</button>
      <button type="button" class="btn btn-secondary btn-small" data-block-add="image" data-block-end>＋ Bild aus der Bildverwaltung</button>
    </div>`;
}

/** Inhalt eines Eintrags zeichnen (Bloecke bzw. Diashow). */
function renderEntryContent(st){
  if(kindOf(st) === "slideshow"){ renderShow(st); return; }
  const el = stationList.querySelector(`.entry-blocks[data-blocks="${CSS.escape(st.key)}"]`);
  if(!el) return;
  if(readOnly){
    el.innerHTML = blocksViewHtml(st.blocks);
    el.hidden = !el.innerHTML;
    return;
  }
  // Leerer Eintrag: gleich ein Textabschnitt zum Losschreiben (Karte: Text ist freiwillig)
  if(!st.blocks.length && kindOf(st) !== "map") st.blocks.push({ key: makeId(), type: "text", text: "" });
  el.hidden = false;
  el.innerHTML = blocksEditHtml(st);
  const preview = stationList.querySelector(`.entry-preview[data-preview="${CSS.escape(st.key)}"]`);
  if(preview && !preview.hidden) renderPreview(st);
}

function renderPreview(st){
  const el = stationList.querySelector(`.entry-preview[data-preview="${CSS.escape(st.key)}"]`);
  if(el) el.innerHTML = `<p class="entry-preview-label">Vorschau</p>${blocksViewHtml(st.blocks) || `<p class="empty-state empty-state-small">Noch kein Inhalt.</p>`}`;
}

/* ---- Diashow ---- */
function renderShow(st){
  const el = stationList.querySelector(`.show-area[data-show="${CSS.escape(st.key)}"]`);
  if(!el) return;
  const sh = st.show;
  const shown = sh.slides.filter(s => imageByKey(s.imageKey));
  const summary = `${shown.length} ${shown.length === 1 ? "Bild" : "Bilder"} · ${EFFECTS[sh.effect]} · ${sh.duration} s je Bild`;
  if(readOnly){
    el.innerHTML = shown.length ? `
      <div class="show-view">
        <button type="button" class="btn btn-primary show-play" data-show-action="play">▶ Dia-Show abspielen</button>
        <span class="show-summary">${escapeHtml(summary)}</span>
      </div>
      <ol class="show-strip is-readonly">${shown.map((s, i) => {
        const img = imageByKey(s.imageKey);
        return `<li class="show-slide"><span class="show-nr">${i + 1}</span><img src="${escapeHtml(imgSrc(img))}" alt="${escapeHtml(img.name)}" loading="lazy" data-zoom="${escapeHtml(img.key)}"></li>`;
      }).join("")}</ol>`
      : `<p class="empty-state empty-state-small">Diese Diashow hat noch keine Bilder.</p>`;
    return;
  }
  const effectOptions = (sel, withDefault) => (withDefault ? `<option value="">Standard (${EFFECTS[sh.effect]})</option>` : "")
    + Object.entries(EFFECTS).map(([v, l]) => `<option value="${v}"${v === sel ? " selected" : ""}>${l}</option>`).join("");
  const n = sh.slides.length;
  el.innerHTML = `
    <div class="show-settings">
      <label class="field"><span>Übergang (Standard)</span><select class="show-effect">${effectOptions(sh.effect, false)}</select></label>
      <label class="field"><span>Anzeige je Bild (Sekunden)</span><input type="number" class="show-duration" min="1" max="600" step="1" value="${sh.duration}" inputmode="numeric"></label>
      <label class="field"><span>Dauer des Übergangs (Sekunden)</span><input type="number" class="show-transition" min="0" max="10" step="0.5" value="${sh.transition}" inputmode="decimal"></label>
    </div>
    <ol class="show-strip" aria-label="Bilder der Diashow – ziehen ordnet neu">${sh.slides.map((s, i) => {
      const img = imageByKey(s.imageKey);
      return `
      <li class="show-slide" data-slide="${s.key}" draggable="true" title="Ziehen: neu anordnen">
        <span class="show-nr">${i + 1}</span>
        ${img ? `<img src="${escapeHtml(imgSrc(img))}" alt="${escapeHtml(img.name)}" loading="lazy" draggable="false">` : `<span class="block-image-missing">Bild fehlt</span>`}
        <select class="slide-effect" aria-label="Übergang zu Bild ${i + 1}">${effectOptions(s.effect, true)}</select>
        <span class="show-slide-tools">
          <button type="button" class="btn btn-icon" data-slide-move="-1" aria-label="Bild ${i + 1} nach vorne"${i === 0 ? " disabled" : ""}>←</button>
          <button type="button" class="btn btn-icon" data-slide-move="1" aria-label="Bild ${i + 1} nach hinten"${i === n - 1 ? " disabled" : ""}>→</button>
          <button type="button" class="btn btn-icon" data-slide-remove aria-label="Bild ${i + 1} aus der Diashow nehmen">✕</button>
        </span>
      </li>`;
    }).join("") || `<li class="empty-state empty-state-small">Noch keine Bilder – „Bilder auswählen“ holt sie aus der Bildverwaltung.</li>`}</ol>
    <div class="show-actions">
      <button type="button" class="btn btn-secondary btn-small" data-show-action="pick">＋ Bilder auswählen</button>
      <button type="button" class="btn btn-secondary btn-small" data-show-action="play"${shown.length ? "" : " disabled"}>▶ Abspielen</button>
      <span class="show-summary">${escapeHtml(summary)}</span>
    </div>`;
}

function playShow(st){
  const sh = st.show;
  const slides = sh.slides.map(s => ({ img: imageByKey(s.imageKey), effect: s.effect })).filter(x => x.img)
    .map(x => ({ src: imgSrc(x.img), name: x.img.name, effect: x.effect || undefined }));
  if(!Diashow.play(slides, sh)) showStatus(`„${st.name}“ hat noch keine Bilder.`, "info");
}

/** Spalten 3/4 eines Listeneintrags: von/bis bzw. Kurzinfo des Typs. */
function indexInfo(st){
  const kind = kindOf(st);
  if(hasDates(kind) && (kind === "station" || st.dateFrom)){
    return `<span class="station-index-date"><small>von</small> ${st.dateFrom ? fmtDate(st.dateFrom) : "–"}</span>
            <span class="station-index-date"><small>bis</small> ${st.dateTo ? fmtDate(st.dateTo) : "–"}</span>`;
  }
  const n = entryCount(st.key);
  const info = kind === "report" ? "ohne Datum"
    : kind === "map" ? `${(st.mapData?.places || []).length} Ort(e)${st.mapData?.route !== false && (st.mapData?.places || []).length > 1 ? " · Route" : ""}`
    : kind === "slideshow" ? `${n} ${n === 1 ? "Bild" : "Bilder"} · ${EFFECTS[st.show.effect]}`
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

function stationsReordered(list){
  workingStations = list;
  renderStationList();
  if(!tripId || workingStations.some(st => !st.id)){
    setDirty(true);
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
      setDirty(true);
    }
  }
  btn.disabled = false;
  renderStationList();
  showStatus(`${missing.length} Station(en) angelegt – mit „Öffnen“ in der Liste kommst du zu jedem Tag.`, "success");
});

/* Eingaben in einem Block: Name, Datum, Notiz, Textabschnitte, Bildlegende, Diashow-Einstellungen */
const blockOf = (st, el) => { const li = el.closest("[data-block]"); return li ? st.blocks.find(b => b.key === li.dataset.block) || null : null; };
const slideOf = (st, el) => { const li = el.closest("[data-slide]"); return li ? st.show.slides.find(s => s.key === li.dataset.slide) || null : null; };

stationList.addEventListener("input", (e) => {
  const st = stationByKey(e.target.closest("li.station-card")?.dataset.key);
  if(!st) return;
  const cl = e.target.classList;
  if(cl.contains("station-edit-name")) st.name = e.target.value;
  if(cl.contains("station-edit-note")) st.note = e.target.value;
  if(cl.contains("block-text-input")){ const b = blockOf(st, e.target); if(b) b.text = e.target.value; }
  if(cl.contains("block-caption")){ const b = blockOf(st, e.target); if(b) b.caption = e.target.value; }
  if(cl.contains("show-duration")) st.show.duration = Math.min(600, Math.max(1, Number(e.target.value) || 6));
  if(cl.contains("show-transition")) st.show.transition = Math.min(10, Math.max(0, Number(e.target.value) || 0));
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

stationList.addEventListener("change", (e) => {
  const st = stationByKey(e.target.closest("li.station-card")?.dataset.key);
  if(!st) return;
  const cl = e.target.classList;
  if(cl.contains("block-align")){
    const b = blockOf(st, e.target);
    if(!b) return;
    b.align = ALIGNS[e.target.value] ? e.target.value : "full";
    const li = e.target.closest("[data-block]");
    li.className = `block block-image align-${b.align}`;
    setDirty(true);
  }else if(cl.contains("show-effect")){
    st.show.effect = EFFECTS[e.target.value] ? e.target.value : "fade";
    setDirty(true);
    renderShow(st);
    renderStationIndex();
    stationList.querySelector(`.show-area[data-show="${CSS.escape(st.key)}"] .show-effect`)?.focus();
  }else if(cl.contains("slide-effect")){
    const s = slideOf(st, e.target);
    if(s){ s.effect = EFFECTS[e.target.value] ? e.target.value : ""; setDirty(true); }
  }
});

/** Bilder aus der Bildverwaltung als Bildbloecke einfuegen (nach Block `afterIndex`, -1 = am Ende). */
async function insertImageBlocks(st, afterIndex){
  const keys = await Picker.open({ multiple: true, title: `Bild(er) in „${st.name || KINDS[kindOf(st)].label}“ einfügen` });
  if(!keys || !keys.length) return;
  const blocks = keys.map(k => ({ key: makeId(), type: "image", imageKey: k, align: keys.length === 1 ? "right" : "full", caption: "" }));
  const at = afterIndex < 0 ? st.blocks.length : afterIndex + 1;
  st.blocks.splice(at, 0, ...blocks);
  setDirty(true);
  renderEntryContent(st);
  renderStationIndex();
  renderLibrary();
  stationList.querySelector(`[data-block="${CSS.escape(blocks[0].key)}"] .block-align`)?.focus();
}

stationList.addEventListener("click", async (e) => {
  const entry = e.target.closest("button[data-open-entry]");
  if(entry){ openStation(entry.dataset.openEntry); return; }
  const zoom = e.target.closest("img[data-zoom]");
  if(zoom){ openImageLightbox(zoom.dataset.zoom); return; }
  const card = e.target.closest("li.station-card");
  const st = card && stationByKey(card.dataset.key);
  if(!st) return;
  if(e.target.closest('button[data-action="station-back"]')){ backToPositions(st); return; }
  if(e.target.closest('[data-show-action="play"]')){ playShow(st); return; }
  if(readOnly) return;
  if(e.target.closest('button[data-action="save"]')){ saveTrip(e.target.closest("button")); return; }
  if(e.target.closest('button[data-action="remove-station"]')){ removeStation(st); return; }
  const prev = e.target.closest('button[data-action="preview"]');
  if(prev){
    const el = card.querySelector(".entry-preview");
    el.hidden = !el.hidden;
    prev.setAttribute("aria-pressed", String(!el.hidden));
    prev.classList.toggle("is-on", !el.hidden);
    if(!el.hidden) renderPreview(st);
    return;
  }

  // Textabschnitte und Bildbloecke
  const add = e.target.closest("button[data-block-add]");
  if(add){
    const b = add.hasAttribute("data-block-end") ? null : blockOf(st, add);
    const index = b ? st.blocks.indexOf(b) : -1;
    if(add.dataset.blockAdd === "image"){ insertImageBlocks(st, index); return; }
    const nb = { key: makeId(), type: "text", text: "" };
    st.blocks.splice(index < 0 ? st.blocks.length : index + 1, 0, nb);
    setDirty(true);
    renderEntryContent(st);
    stationList.querySelector(`[data-block="${CSS.escape(nb.key)}"] textarea`)?.focus();
    return;
  }
  const mvBlock = e.target.closest("button[data-block-move]");
  if(mvBlock){
    const b = blockOf(st, mvBlock);
    const i = st.blocks.indexOf(b), j = i + Number(mvBlock.dataset.blockMove);
    if(i < 0 || j < 0 || j >= st.blocks.length) return;
    [st.blocks[i], st.blocks[j]] = [st.blocks[j], st.blocks[i]];
    setDirty(true);
    renderEntryContent(st);
    stationList.querySelector(`[data-block="${CSS.escape(b.key)}"] [data-block-move="${mvBlock.dataset.blockMove}"]:not(:disabled)`)?.focus();
    return;
  }
  const rmBlock = e.target.closest("button[data-block-remove]");
  if(rmBlock){
    const b = blockOf(st, rmBlock);
    if(!b) return;
    if(b.type === "text" && b.text.trim() && !window.confirm("Diesen Textabschnitt entfernen?")) return;
    st.blocks = st.blocks.filter(x => x !== b);
    setDirty(true);
    renderEntryContent(st);
    renderStationIndex();
    renderLibrary();
    return;
  }
  const replace = e.target.closest('[data-block-action="replace"]');
  if(replace){
    const b = blockOf(st, replace);
    if(!b) return;
    const keys = await Picker.open({ multiple: false, title: "Anderes Bild wählen", selected: imageByKey(b.imageKey) ? [b.imageKey] : [] });
    if(!keys || !keys[0]) return;
    b.imageKey = keys[0];
    setDirty(true);
    renderEntryContent(st);
    renderLibrary();
    return;
  }

  // Diashow
  if(e.target.closest('[data-show-action="pick"]')){
    const keys = await Picker.open({ multiple: true, title: `Bilder für „${st.name || "Diashow"}“` });
    if(!keys || !keys.length) return;
    st.show.slides.push(...keys.map(k => ({ key: makeId(), imageKey: k, effect: "" })));
    setDirty(true);
    renderShow(st);
    renderStationIndex();
    renderLibrary();
    return;
  }
  const mvSlide = e.target.closest("button[data-slide-move]");
  if(mvSlide){
    const s = slideOf(st, mvSlide);
    const i = st.show.slides.indexOf(s), j = i + Number(mvSlide.dataset.slideMove);
    if(i < 0 || j < 0 || j >= st.show.slides.length) return;
    [st.show.slides[i], st.show.slides[j]] = [st.show.slides[j], st.show.slides[i]];
    setDirty(true);
    renderShow(st);
    stationList.querySelector(`[data-slide="${CSS.escape(s.key)}"] [data-slide-move="${mvSlide.dataset.slideMove}"]:not(:disabled)`)?.focus();
    return;
  }
  const rmSlide = e.target.closest("button[data-slide-remove]");
  if(rmSlide){
    const s = slideOf(st, rmSlide);
    st.show.slides = st.show.slides.filter(x => x !== s);
    setDirty(true);
    renderShow(st);
    renderStationIndex();
    renderLibrary();
  }
});

/* Bilder einer Diashow per Ziehen neu ordnen */
let slideDrag = null;      // { st, key }
stationList.addEventListener("dragstart", (e) => {
  const li = e.target.closest?.("li[data-slide]");
  if(!li || readOnly) return;
  const st = stationByKey(li.closest("li.station-card").dataset.key);
  slideDrag = { st, key: li.dataset.slide };
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", "");
  requestAnimationFrame(() => li.classList.add("is-dragging"));
});
stationList.addEventListener("dragover", (e) => {
  if(!slideDrag) return;
  const li = e.target.closest("li[data-slide]");
  if(!li) return;
  e.preventDefault();
  const r = li.getBoundingClientRect();
  stationList.querySelectorAll(".is-drop-before, .is-drop-after").forEach(x => x.classList.remove("is-drop-before", "is-drop-after"));
  li.classList.add(e.clientX > r.left + r.width / 2 ? "is-drop-after" : "is-drop-before");
});
stationList.addEventListener("drop", (e) => {
  if(!slideDrag) return;
  const li = e.target.closest("li[data-slide]");
  if(!li) return;
  e.preventDefault();
  const { st, key } = slideDrag;
  const moving = st.show.slides.find(s => s.key === key);
  const list = st.show.slides.filter(s => s !== moving);
  let to = list.findIndex(s => s.key === li.dataset.slide);
  if(to < 0 || !moving) return;
  if(li.classList.contains("is-drop-after")) to++;
  list.splice(to, 0, moving);
  st.show.slides = list;
  slideDrag = null;
  setDirty(true);
  renderShow(st);
});
stationList.addEventListener("dragend", () => {
  slideDrag = null;
  stationList.querySelectorAll(".is-dragging, .is-drop-before, .is-drop-after").forEach(x => x.classList.remove("is-dragging", "is-drop-before", "is-drop-after"));
});

/** Block schliessen, zurueck zur Liste - die Zeile dieses Eintrags bekommt den Fokus. */
function backToPositions(st){
  openStation(null);
  const wrap = document.getElementById("stationIndexWrap");
  wrap.scrollIntoView({ behavior: "smooth", block: "start" });
  if(st) wrap.querySelector(`button[data-open="${CSS.escape(st.key)}"]`)?.focus({ preventScroll: true });
}

/** Eintrag entfernen: gespeicherte sofort (mit Rueckfrage). Die Bilder bleiben in der Bildverwaltung. */
function removeStation(st){
  const drop = () => {
    workingStations = workingStations.filter(x => x !== st);
    if(favoriteKey === st.key) favoriteKey = null;
    renderStationList();
    renderLibrary();
  };
  if(!st.id || !tripId){ drop(); return; }
  if(!window.confirm(`„${st.name}“ entfernen?\nDie Bilder bleiben in der Bildverwaltung.`)) return;
  const job = uploadQueue.then(async () => {
    try{
      await API.del(`/stations/${enc(st.id)}`);
      drop();
      showStatus(`„${st.name}“ entfernt.`, "success");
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
  stationNameInput.placeholder = `Name – z. B. ${{ station: "Florenz", overview: "Reiseübersicht", report: "Reisebericht", map: "Route durch die Toskana", slideshow: "Die schönsten Bilder" }[stationKindInput.value]}`;
}
stationKindInput.addEventListener("change", updateAddRow);

/** Eingetippten Eintrag uebernehmen - bei einer gespeicherten Reise sofort auf dem Server.
    Ohne Namen bekommen alle Typen ausser Station den Namen ihres Typs - aber nur mit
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
    setDirty(true);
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

/* =========================================================================
   Bildverwaltung: alle Bilder der Reise, in Ordnern mit Unterordnern.
   Nur beim Bearbeiten sichtbar. Eintraege und Diashows waehlen ihre Bilder
   von hier (Auswahlfenster). Hochladen, Zeichnen, Ordner, Verschieben und
   Loeschen gelten sofort.
   ========================================================================= */
const libraryBlock = document.getElementById("libraryBlock");
const imagesArea = imageListEl;          // Bilder und Ordner der Bildverwaltung
const folderByKey = (key) => workingFolders.find(f => f.key === key) || null;
const childFolders = (pk) => workingFolders.filter(f => (f.parentKey || null) === (pk || null));
const closedFolders = new Set();         // zugeklappte Ordner (nur Anzeige)
/** "Neuseeland / Nordinsel" */
function folderPath(f){
  const names = [];
  for(let cur = f, guard = 0; cur && guard < 50; cur = folderByKey(cur.parentKey), guard++) names.unshift(cur.name);
  return names.join(" / ");
}
/** Alle Ordner in Baum-Reihenfolge mit Tiefe. */
function folderTree(pk = null, depth = 0, out = []){
  childFolders(pk).forEach(f => { out.push({ f, depth }); folderTree(f.key, depth + 1, out); });
  return out;
}
/** Liegt Ordner `key` in (oder ist) Ordner `ancestor`? */
function isInside(key, ancestor){
  for(let cur = folderByKey(key), guard = 0; cur && guard < 50; cur = folderByKey(cur.parentKey), guard++) if(cur.key === ancestor) return true;
  return false;
}

async function createFolder(parentKey){
  if(readOnly) return;
  if(!tripId){ showStatus("Bitte die Reise zuerst speichern – dann lassen sich Ordner anlegen.", "info"); return; }
  const parent = parentKey ? folderByKey(parentKey) : null;
  const name = (window.prompt(parent ? `Name des Unterordners in „${parent.name}“:` : "Name des neuen Ordners:", "Neuer Ordner") || "").trim();
  if(!name) return;
  try{
    const saved = await API.post(`/trips/${enc(tripId)}/folders`, { parentId: parent ? parent.id : null, name });
    workingFolders.push({ key: saved.id, id: saved.id, parentKey: parent ? parent.key : null, name: saved.name });
    if(parent) closedFolders.delete(parent.key);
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

/** Ordner in einen anderen Ordner (oder auf die oberste Ebene) verschieben - sofort. */
async function moveFolder(f, parentKey){
  if((f.parentKey || null) === (parentKey || null) || (parentKey && isInside(parentKey, f.key))) return;
  const parent = parentKey ? folderByKey(parentKey) : null;
  try{
    await API.put(`/folders/${enc(f.id)}`, { parentId: parent ? parent.id : null });
    f.parentKey = parent ? parent.key : null;
    if(parent) closedFolders.delete(parent.key);
    renderImageList();
    showStatus(`Ordner „${f.name}“ liegt jetzt ${parent ? `in „${parent.name}“` : "auf der obersten Ebene"}.`, "success");
  }catch(err){
    showStatus(`Ordner konnte nicht verschoben werden: ${err.message}`, "error");
  }
}

async function removeFolder(f){
  const n = workingImages.filter(i => i.folderKey === f.key).length;
  const subs = childFolders(f.key).length;
  const parent = f.parentKey ? folderByKey(f.parentKey) : null;
  const where = parent ? `in „${parent.name}“` : "eine Ebene höher";
  if(!window.confirm(`Ordner „${f.name}“ entfernen?${n || subs ? `\nSeine ${n} Bild(er)${subs ? ` und ${subs} Unterordner` : ""} kommen ${where} – nichts wird gelöscht.` : ""}`)) return;
  try{
    await API.del(`/folders/${enc(f.id)}`);
    workingImages.forEach(i => { if(i.folderKey === f.key) i.folderKey = f.parentKey || null; });
    childFolders(f.key).forEach(c => { c.parentKey = f.parentKey || null; });
    workingFolders = workingFolders.filter(x => x !== f);
    renderImageList();
    showStatus(`Ordner „${f.name}“ entfernt.`, "success");
  }catch(err){
    showStatus(`Ordner konnte nicht entfernt werden: ${err.message}`, "error");
  }
}

libraryBlock.addEventListener("click", (e) => {
  if(readOnly) return;
  if(e.target.closest('button[data-action="new-folder"]')){ createFolder(null); return; }
  if(e.target.closest('button[data-action="library-draw"]')){ drawNewImage(null); return; }
  const section = e.target.closest(".image-folder");
  const f = section && folderByKey(section.dataset.folderKey);
  if(!f) return;
  const action = e.target.closest("[data-folder-action]")?.dataset.folderAction;
  if(action === "toggle"){
    if(closedFolders.has(f.key)) closedFolders.delete(f.key); else closedFolders.add(f.key);
    renderLibrary();
    imagesArea.querySelector(`.image-folder[data-folder-key="${CSS.escape(f.key)}"] .image-folder-toggle`)?.focus();
  }
  else if(action === "subfolder") createFolder(f.key);
  else if(action === "draw") drawNewImage(f.key);
  else if(action === "rename") renameFolder(f);
  else if(action === "remove") removeFolder(f);
});
libraryBlock.addEventListener("change", (e) => {
  if(e.target.classList.contains("folder-image-input")){
    const f = folderByKey(e.target.dataset.folder);
    if(f) addImageFiles(e.target.files, f.key);
    e.target.value = "";
  }
});

/* ---- Bilder ---- */
/** Zeichenblatt mit gespeichertem Inhalt - laesst sich wieder bearbeiten. */
const isEditableDrawing = (img) => !!(img.scene || img.hasScene);

/* Jedes Bild liegt in einem Ordner (folderKey) oder ohne Ordner (null).
   Die Reihenfolge innerhalb eines Ordners ist die Reihenfolge in workingImages. */
const groupOf = (img) => img.folderKey || null;
const groupList = (fk) => workingImages.filter(i => groupOf(i) === (fk || null));

/** Neue Reihenfolge eines Ordners in workingImages zurueckschreiben. */
function setGroupOrder(fk, ordered){
  let k = 0;
  workingImages = workingImages.map(img => groupOf(img) === (fk || null) ? ordered[k++] : img);
}

/** Alles neu zeichnen, was Bilder zeigt - ausser den Bloecken (dort wird evtl. gerade getippt). */
function renderImageList(focusKey){
  renderLibrary();
  renderStationIndex();
  renderHero();
  Picker.render();
  if(focusKey) imagesArea.querySelector(`.image-thumb[data-key="${CSS.escape(focusKey)}"]`)?.focus();
}

function thumbsHtml(group){
  const count = group.length;
  return group.map((img, i) => {
    const used = usageOf(img.key);
    return `
    <div class="image-thumb" data-key="${img.key}" tabindex="0" draggable="${readOnly ? "false" : "true"}"
         aria-label="Bild ${i + 1} von ${count}: ${escapeHtml(img.name)}"
         title="Ziehen: neu anordnen oder in einen Ordner · Rechtsklick: Menü · Doppelklick: vergrößern">
      <img src="${escapeHtml(imgSrc(img))}" alt="${escapeHtml(img.name)}" loading="lazy" draggable="false">
      <button type="button" class="image-menu-btn" data-action="image-menu" aria-label="Menü für dieses Bild" aria-haspopup="menu">⋯</button>
      ${img.id && img.id === coverImageId ? `<span class="image-cover-badge" title="Titelbild der Reise">★ Titelbild</span>` : ""}
      ${used.length ? `<span class="image-used-badge" title="Verwendet in: ${escapeHtml(used.map(st => st.name || KINDS[kindOf(st)].label).join(", "))}">↗ ${used.length}</span>` : ""}
      <div class="image-actions">
        <button type="button" class="image-edit" data-action="edit-drawing" title="${isEditableDrawing(img) ? "Im Zeichenblatt mit allen Objekten weiter bearbeiten" : "Im Zeichenblatt bearbeiten – z. B. einen Titel einfügen. Das Original bleibt erhalten."}">✎ Bearbeiten</button>
        ${img.hasOriginal ? `<button type="button" class="image-restore" data-action="restore-original" title="Alle Bearbeitungen verwerfen und das Originalbild wiederherstellen">↺ Original</button>` : ""}
      </div>
      <button type="button" class="image-remove" data-action="remove-image" aria-label="Bild entfernen">✕</button>
      ${img.deleting ? `<span class="image-state is-saving" role="status">Löscht…</span>`
        : img.saving ? `<span class="image-state is-saving" role="status">Speichert…</span>`
        : img.isNew ? `<span class="image-state is-pending" title="Wird mit „Speichern“ in der Reise gesichert">nicht gespeichert</span>` : ""}
    </div>`;
  }).join("");
}

function folderHtml(f){
  const imgs = groupList(f.key);
  const subs = childFolders(f.key);
  const open = !closedFolders.has(f.key);
  const key = escapeHtml(f.key);
  return `
    <section class="image-folder${open ? "" : " is-closed"}" data-folder-key="${key}">
      <header class="image-folder-head" draggable="true" title="Ziehen: Ordner in einen anderen Ordner verschieben">
        <button type="button" class="image-folder-toggle" data-folder-action="toggle" aria-expanded="${open}">
          <span aria-hidden="true">${open ? "📂" : "📁"}</span> ${escapeHtml(f.name)}
          <span class="image-folder-count" title="${imgs.length} Bild(er)${subs.length ? `, ${subs.length} Unterordner` : ""}">${imgs.length}${subs.length ? ` · 📁 ${subs.length}` : ""}</span>
        </button>
        <span class="image-folder-tools">
          <label class="btn btn-ghost btn-small" title="Bilder direkt in diesen Ordner hochladen">📷＋
            <input type="file" class="folder-image-input" data-folder="${key}" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" multiple hidden>
          </label>
          <button type="button" class="btn btn-ghost btn-small" data-folder-action="draw" title="Zeichnung in diesen Ordner">🎨</button>
          <button type="button" class="btn btn-ghost btn-small" data-folder-action="subfolder" title="Unterordner anlegen">📁＋</button>
          <button type="button" class="btn btn-ghost btn-small" data-folder-action="rename" title="Ordner umbenennen">✎</button>
          <button type="button" class="btn btn-ghost btn-small" data-folder-action="remove" title="Ordner entfernen – Bilder und Unterordner bleiben erhalten">✕</button>
        </span>
      </header>
      <div class="image-folder-body"${open ? "" : " hidden"}>
        <div class="image-list" data-folder="${key}">${thumbsHtml(imgs) || `<p class="empty-state empty-state-small">Leer – Bilder hierher ziehen.</p>`}</div>
        ${subs.map(folderHtml).join("")}
      </div>
    </section>`;
}

/** Bildverwaltung: zuerst die Bilder ohne Ordner, dann die Ordner (aufklappbar, verschachtelt). */
function renderLibrary(){
  workingImages.forEach(img => { if(img.folderKey && !folderByKey(img.folderKey)) img.folderKey = null; });
  const root = groupList(null);
  imagesArea.innerHTML = `
    <div class="image-list library-root" data-folder="">${thumbsHtml(root)
      || `<p class="empty-state empty-state-small">${workingImages.length ? "Bilder ohne Ordner – hierher ziehen." : "Noch keine Bilder – oben hochladen oder zeichnen."}</p>`}</div>
    ${childFolders(null).map(folderHtml).join("")}`;
  document.getElementById("libraryCount").textContent = workingImages.length ? `${workingImages.length} Bild(er) · ${workingFolders.length} Ordner` : "";
}

/* =========================================================================
   Auswahlfenster: Bilder aus der Bildverwaltung waehlen (eines oder mehrere,
   die Nummern geben die Reihenfolge). Neue Bilder lassen sich hier direkt
   hochladen - sie sind gleich gewaehlt.
   ========================================================================= */
const Picker = (() => {
  const dialog = document.getElementById("pickDialog");
  const grid = document.getElementById("pickGrid");
  const folderSel = document.getElementById("pickFolder");
  const info = document.getElementById("pickInfo");
  const applyBtn = document.getElementById("pickApplyBtn");
  let selected = [], multiple = true, resolver = null;
  let choice = "*";      // gewaehlter Ordner: "*" alle, "" ohne Ordner, sonst Ordner-key

  function render(){
    if(!dialog.open) return;
    const tree = folderTree();
    folderSel.innerHTML = `<option value="*">Alle Ordner</option><option value="">Ohne Ordner</option>`
      + tree.map(({ f, depth }) => `<option value="${escapeHtml(f.key)}">${"   ".repeat(depth)}📁 ${escapeHtml(f.name)}</option>`).join("");
    if(![...folderSel.options].some(o => o.value === choice)) choice = "*";
    folderSel.value = choice;
    const all = folderSel.value === "*";
    const groups = all
      ? [{ key: null, title: "Ohne Ordner" }, ...tree.map(({ f }) => ({ key: f.key, title: folderPath(f) }))]
      : [{ key: folderSel.value || null, title: folderSel.value ? folderPath(folderByKey(folderSel.value)) : "Ohne Ordner" }];
    const scroll = grid.scrollTop;
    grid.innerHTML = groups.map(g => {
      const imgs = groupList(g.key).filter(i => imgSrc(i));
      if(!imgs.length && all) return "";
      return `
        <section class="pick-group">
          <h3 class="pick-group-title">${g.key ? "📁 " : ""}${escapeHtml(g.title)} <small>${imgs.length}</small></h3>
          <div class="pick-list">${imgs.map(img => {
            const n = selected.indexOf(img.key);
            return `<button type="button" class="pick-thumb${n >= 0 ? " is-selected" : ""}" data-pick="${escapeHtml(img.key)}" aria-pressed="${n >= 0}" title="${escapeHtml(img.name)}">
              <img src="${escapeHtml(imgSrc(img))}" alt="${escapeHtml(img.name)}" loading="lazy">${n >= 0 ? `<span class="pick-nr">${multiple ? n + 1 : "✓"}</span>` : ""}</button>`;
          }).join("") || `<p class="empty-state empty-state-small">Keine Bilder in diesem Ordner.</p>`}</div>
        </section>`;
    }).join("") || `<p class="empty-state">Noch keine Bilder – mit „📷 Hochladen“ welche hinzufügen.</p>`;
    grid.scrollTop = scroll;
    info.textContent = multiple
      ? (selected.length ? `${selected.length} Bild(er) gewählt – die Nummern geben die Reihenfolge.` : "Bilder anklicken – mehrere möglich, die Nummern geben die Reihenfolge.")
      : (selected.length ? "1 Bild gewählt." : "Ein Bild anklicken – Doppelklick übernimmt es sofort.");
    applyBtn.disabled = !selected.length;
    applyBtn.textContent = selected.length > 1 ? `${selected.length} Bilder übernehmen` : "Übernehmen";
  }

  /** Oeffnen -> Promise mit den gewaehlten Bild-keys (null = abgebrochen). */
  function open({ multiple: m = true, title = "Bilder auswählen", selected: pre = [] } = {}){
    if(resolver) finish(null);
    multiple = m;
    selected = [...pre];
    document.getElementById("pickTitle").textContent = title;
    choice = "*";
    dialog.showModal();
    render();
    return new Promise(res => { resolver = res; });
  }

  function finish(result){
    const r = resolver;
    resolver = null;
    if(dialog.open) dialog.close();
    if(r) r(result);
  }

  grid.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick]");
    if(!b) return;
    const k = b.dataset.pick, i = selected.indexOf(k);
    if(i >= 0) selected.splice(i, 1);
    else if(multiple) selected.push(k);
    else selected = [k];
    render();
    grid.querySelector(`[data-pick="${CSS.escape(k)}"]`)?.focus();
  });
  grid.addEventListener("dblclick", (e) => {
    const b = e.target.closest("[data-pick]");
    if(!multiple && b) finish([b.dataset.pick]);
  });
  applyBtn.addEventListener("click", () => finish([...selected]));
  dialog.addEventListener("close", () => { if(resolver) finish(null); });
  folderSel.addEventListener("change", () => { choice = folderSel.value; render(); });
  document.getElementById("pickUpload").addEventListener("change", (e) => {
    const fk = folderSel.value === "*" ? null : (folderSel.value || null);
    addImageFiles(e.target.files, fk, (entry) => {
      if(multiple) selected.push(entry.key); else selected = [entry.key];
      render();
    });
    e.target.value = "";
  });
  return { open, render };
})();

/** Zeitpunkt, zu dem ein gespeichertes Bild entstand: Erstellzeit oder Zeitstempel in der id. */
function imageTime(img){
  if(img.createdAt){ const t = Date.parse(img.createdAt); if(Number.isFinite(t)) return t; }
  if(img.id){ const t = parseInt(img.id.slice(0, -8), 36); if(Number.isFinite(t)) return t; }
  return null;
}

/** Eintraege neu zeichnen, die ein Bild zeigen (nach Bearbeiten/Wiederherstellen/Loeschen). */
const refreshUsers = (key) => usageOf(key).forEach(renderEntryContent);

/* Zeichenblatt wieder bearbeiten: Inhalt laden, Zeichenblatt oeffnen, das
   Ergebnis ersetzt das bisherige Bild an derselben Stelle und behaelt
   seine Erstellzeit und seinen key - Bloecke und Diashows zeigen es weiter. */
imagesArea.addEventListener("click", async (e) => {
  const editBtn = e.target.closest('button[data-action="edit-drawing"]');
  if(!editBtn || readOnly) return;
  const key = editBtn.closest(".image-thumb").dataset.key;
  let original = imageByKey(key);
  if(!original) return;
  editBtn.disabled = true;
  // Laeuft noch das Hochladen, erst abwarten - nur ein gespeichertes Foto behaelt sein Original
  if(original.saving) await uploadQueue;
  original = imageByKey(key) || original;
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
    const entry = { key, name, dataUrl, scene: newScene, isNew: true, folderKey: original.folderKey || null,
      createdAt: time ? new Date(time).toISOString() : undefined };
    workingImages[idx] = entry;
    renderImageList();
    refreshUsers(key);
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
  const entry = imageByKey(key);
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
      refreshUsers(key);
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

/** Bild aus allen Bloecken und Diashows nehmen. */
function dropImageRefs(key){
  usageOf(key).forEach(st => {
    st.blocks = st.blocks.filter(b => !(b.type === "image" && b.imageKey === key));
    st.show.slides = st.show.slides.filter(s => s.imageKey !== key);
    renderEntryContent(st);
  });
}

/* Entfernen: gespeicherte Bilder werden sofort endgueltig geloescht (mit
   Rueckfrage); laeuft gerade noch ihr Upload, wird danach geloescht.
   Bloecke und Diashows mit diesem Bild verlieren es. */
imagesArea.addEventListener("click", (e) => {
  if(!e.target.closest('button[data-action="remove-image"]') || readOnly) return;
  const key = e.target.closest(".image-thumb").dataset.key;
  const entry = imageByKey(key);
  if(!entry) return;
  const kind = isEditableDrawing(entry) ? "Zeichenblatt" : "Bild";
  const stored = entry.id || entry.saving;
  const used = usageOf(key);
  const usedNote = used.length ? `\nEs wird verwendet in: ${used.map(st => `„${st.name}“`).join(", ")} – dort verschwindet es.` : "";
  if((stored || used.length) && !window.confirm(`${kind} „${entry.name}“ endgültig löschen?${stored ? "\nEs wird sofort aus der Datenbank entfernt." : ""}${usedNote}`)) return;
  if(!stored){
    // nur vorgemerkt, nie gespeichert: einfach weglassen
    dropImageRefs(key);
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
      dropImageRefs(key);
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
        setDirty(true);
        renderImageList();
        showStatus(`${label} vorgemerkt – bitte einen Reisenamen eingeben, dann wird es mit „Speichern“ dauerhaft gesichert.`, "info");
        return;
      }
      showStatus(`Die Reise „${created.name}“ wurde angelegt.`, "success");
      // Weitere vorgemerkte Bilder hinterher speichern
      workingImages.filter(i => i !== entry && i.isNew && !i.saving && i.dataUrl).forEach(i => storeImageNow(i, null, "Bild"));
    }
    const folder = entry.folderKey ? folderByKey(entry.folderKey) : null;
    const saved = await API.post(`/trips/${enc(tripId)}/images`, {
      name: entry.name, dataUrl: entry.dataUrl, scene: entry.scene || undefined,
      createdAt: entry.createdAt || undefined, replaces: replaces || undefined,
      folderId: folder && folder.id ? folder.id : null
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
    setDirty(true);          // bleibt vorgemerkt und geht mit "Speichern" mit
    renderImageList();
    showStatus(`${label} konnte nicht sofort gespeichert werden (${err.message}) – es wird mit „Speichern“ erneut versucht.`, "error");
  }
}

/** Inhalt eines Eintrags fuer den Server: Bild-keys werden Bild-ids. */
function entryPayload(s){
  const kind = kindOf(s);
  const idOf = (key) => imageByKey(key)?.id || null;
  const out = { id: s.id || undefined, kind, name: s.name, note: s.note, dateFrom: s.dateFrom, dateTo: s.dateTo,
    mapData: kind === "map" ? (maps.get(s.key)?.getData() || s.mapData || null) : null,
    blocks: kind === "slideshow" ? [] : s.blocks
      .map(b => b.type === "text" ? { type: "text", text: b.text } : { type: "image", imageId: idOf(b.imageKey), align: b.align, caption: b.caption })
      .filter(b => b.type === "text" || b.imageId) };
  if(kind === "slideshow"){
    out.slides = { effect: s.show.effect, duration: s.show.duration, transition: s.show.transition,
      slides: s.show.slides.map(sl => ({ imageId: idOf(sl.imageKey), effect: sl.effect })).filter(sl => sl.imageId) };
  }
  return out;
}

/**
 * Formularinhalt als Reise-Daten (fuer Speichern und das automatische Anlegen).
 * Bilder gehen nie mit - sie werden einzeln und sofort gespeichert; Speichern
 * loescht nie ein Bild. Eintraege mit Kennung werden geaendert, neue angelegt.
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
    stations: workingStations.map(entryPayload),
  };
}

/**
 * Neue Reise anlegen (samt Eintraegen), sobald sie einen Namen hat - beim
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
  // Eintraege bekommen ihre Kennungen (gleiche Reihenfolge wie geschickt)
  workingStations.forEach((st, i) => { if(trip.stations[i]) st.id = trip.stations[i].id; });
  document.title = `Travelfy – ${trip.name}`;
  applyAccess();     // u.a. "Reise löschen" einblenden
  return trip;
}

const pendingImageReads = new Set();

/** Dateien einlesen und sofort speichern - in die Bildverwaltung, optional in einen Ordner. */
function addImageFiles(files, folderKey = null, onAdded = null){
  Array.from(files || []).forEach(file => {
    const read = new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => {
        const entry = { key: makeId(), name: file.name, dataUrl: reader.result, isNew: true, folderKey: folderKey || null };
        workingImages.push(entry);
        if(folderKey) closedFolders.delete(folderKey);
        renderImageList();
        if(onAdded) onAdded(entry);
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
  addImageFiles(imageInput.files, null);
  imageInput.value = "";
});

/** Leeres Zeichenblatt - die fertige Zeichnung kommt in die Bildverwaltung (optional in einen Ordner). */
function drawNewImage(folderKey = null){
  Zeichnen.open(({ name, dataUrl, scene }) => {
    const entry = { key: makeId(), name, dataUrl, scene, isNew: true, folderKey: folderKey || null };
    workingImages.push(entry);
    renderImageList();
    storeImageNow(entry, null, "Zeichnung");
  });
}

/* ---- Lightbox ---- */
const imageLightbox = document.getElementById("imageLightbox");
const imageLightboxImg = document.getElementById("imageLightboxImg");

function closeImageLightbox(){
  imageLightbox.hidden = true;
  imageLightboxImg.src = "data:,";
}

function openImageLightbox(key){
  const img = imageByKey(key);
  if(!img) return;
  imageLightboxImg.src = imgSrc(img);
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

/* ---- Bilder neu anordnen und in Ordner legen: Kontextmenue und Ziehen ----
   Alles sofort gespeichert (Reihenfolge: images.position, Ordner: images.folder_id). */

/** Bild innerhalb seines Ordners an Platz `to` verschieben. */
function moveImage(key, to){
  const img = imageByKey(key);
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

/** Bild in einen anderen Ordner legen (null = ohne Ordner) - sofort; optional an Platz `index`. */
function moveImageToFolder(key, folderKey, index = null){
  const img = imageByKey(key);
  if(!img || groupOf(img) === (folderKey || null)) return;
  const folder = folderKey ? folderByKey(folderKey) : null;
  img.folderKey = folder ? folder.key : null;
  // ans Ende des neuen Ordners, dann ggf. an den gewuenschten Platz
  workingImages = [...workingImages.filter(i => i !== img), img];
  if(index !== null){
    const group = groupList(img.folderKey).filter(i => i !== img);
    group.splice(Math.max(0, Math.min(group.length, index)), 0, img);
    setGroupOrder(img.folderKey, group);
  }
  if(folder) closedFolders.delete(folder.key);
  renderImageList(key);
  const where = folder ? `Ordner „${folderPath(folder)}“` : "„ohne Ordner“";
  if(!img.id || !tripId){ showStatus(`Bild nach ${where} verschoben.`, "success"); return; }
  const job = uploadQueue.then(async () => {
    try{
      await API.put(`/images/${enc(img.id)}/folder`, { folderId: folder ? folder.id : null });
      showStatus(`Bild nach ${where} verschoben – gespeichert.`, "success");
    }catch(err){
      showStatus(`Bild konnte nicht verschoben werden: ${err.message}`, "error");
    }
  });
  uploadQueue = job.catch(() => {});
  if(index !== null) imagesReordered(key, `Bild nach ${where} verschoben`);
}

/** Bilder eines Ordners sortieren. Ohne Zeit (noch nicht gespeichert) kommen ans Ende. */
function sortImages(mode, key){
  const sample = imageByKey(key);
  const fk = sample ? groupOf(sample) : null;
  const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
  const groupNow = groupList(fk);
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
  setGroupOrder(fk, sorted);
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
  const img = imageByKey(key);
  if(!img) return;
  const group = groupList(groupOf(img));
  const pos = group.indexOf(img);
  const last = group.length - 1;
  const item = (action, label, disabled = false) =>
    `<button type="button" role="menuitem" data-menu="${action}"${disabled ? " disabled" : ""}>${label}</button>`;
  const head = (label) => `<div class="image-context-head" role="presentation">${label}</div>`;
  let html = item("zoom", "🔍 Vergrössern");
  if(!readOnly){
    const tree = folderTree().filter(({ f }) => f.key !== img.folderKey);
    html += head("Neu anordnen")
      + item("first", "⇤ An den Anfang", pos === 0)
      + item("prev", "← Einen Platz nach vorne", pos === 0)
      + item("next", "→ Einen Platz nach hinten", pos === last)
      + item("last", "⇥ Ans Ende", pos === last)
      + head(img.folderKey ? "Bilder dieses Ordners sortieren" : "Bilder ohne Ordner sortieren")
      + item("time-asc", "Älteste zuerst", last < 1)
      + item("time-desc", "Neueste zuerst", last < 1)
      + item("name-asc", "Name A–Z", last < 1)
      + item("name-desc", "Name Z–A", last < 1)
      + (tree.length || img.folderKey ? head("In Ordner legen")
        + (img.folderKey ? item("move:", "→ ohne Ordner") : "")
        + tree.map(({ f, depth }) => item(`move:${f.key}`, `${"   ".repeat(depth)}📁 ${escapeHtml(f.name)}`)).join("") : "")
      + `<div class="image-context-sep" role="separator"></div>`
      + (img.id && tripId ? (img.id === coverImageId ? item("cover-off", "☆ Nicht mehr Titelbild") : item("cover", "★ Als Titelbild verwenden")) : "")
      + item("edit", isEditableDrawing(img) ? "✎ Im Zeichenblatt bearbeiten" : "✎ Im Zeichenblatt bearbeiten (Titel …)")
      + (img.hasOriginal && img.id ? item("restore", "↺ Originalbild wiederherstellen") : "")
      + item("remove", "✕ Bild löschen");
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
  const img = imageByKey(key);
  const action = btn.dataset.menu;
  closeImageMenu(action === "zoom");
  if(!img) return;
  const group = groupList(groupOf(img));
  const pos = group.indexOf(img);
  if(action.startsWith("move:")){ moveImageToFolder(key, action.slice(5) || null); return; }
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
  const img = imageByKey(key);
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

/* Ziehen und Ablegen: Bilder (neu anordnen, in Ordner legen) und Ordner (in
   einen anderen Ordner bzw. auf die oberste Ebene). Eigene Datentypen, damit
   Dateien von aussen nicht stoeren. */
const DRAG_TYPE = "application/x-travelfy-image";
const FOLDER_DRAG = "application/x-travelfy-folder";
let dragKey = null;
let folderDragKey = null;

function clearDropMarks(){
  imagesArea.querySelectorAll(".is-drop-before, .is-drop-after, .is-drop-list").forEach(el => el.classList.remove("is-drop-before", "is-drop-after", "is-drop-list"));
}

/** Ziel-Liste unter dem Zeiger: eine Bildliste oder die eigene Liste des Ordners darunter. */
const dropListOf = (e) => e.target.closest?.(".image-list")
  || e.target.closest?.(".image-folder")?.querySelector(":scope > .image-folder-body > .image-list") || imagesArea.querySelector(".library-root");
const isShown = (el) => !!el && el.getClientRects().length > 0;

/** Einfuegeplatz (Index in der Ziel-Liste ohne das gezogene Bild) und Markierung zum Zeiger. */
function dropTarget(e, listEl){
  const thumbs = [...listEl.querySelectorAll(":scope > .image-thumb")].filter(t => t.dataset.key !== dragKey);
  if(!thumbs.length || !isShown(listEl)) return { index: 0, thumb: null, after: false };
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

/** Ziel-Ordner fuer einen gezogenen Ordner: der Ordner unter dem Zeiger, sonst oberste Ebene. */
const folderDropOf = (e) => e.target.closest?.(".image-folder")?.dataset.folderKey || null;

imagesArea.addEventListener("dragstart", (e) => {
  if(readOnly) return;
  const thumb = e.target.closest?.(".image-thumb");
  if(thumb){
    dragKey = thumb.dataset.key;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(DRAG_TYPE, dragKey);
    e.dataTransfer.setData("text/plain", "");
    closeImageMenu(false);
    // erst nach dem Erzeugen des Zieh-Bildes abdunkeln
    requestAnimationFrame(() => thumb.classList.add("is-dragging"));
    return;
  }
  const head = e.target.closest?.(".image-folder-head");
  if(head){
    folderDragKey = head.closest(".image-folder").dataset.folderKey;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(FOLDER_DRAG, folderDragKey);
    e.dataTransfer.setData("text/plain", "");
    requestAnimationFrame(() => head.closest(".image-folder").classList.add("is-dragging"));
  }
});

imagesArea.addEventListener("dragover", (e) => {
  if(folderDragKey){
    const target = folderDropOf(e);
    if(target && isInside(target, folderDragKey)) return;     // nicht in sich selbst
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    clearDropMarks();
    (target ? imagesArea.querySelector(`.image-folder[data-folder-key="${CSS.escape(target)}"]`) : imagesArea.querySelector(".library-root"))?.classList.add("is-drop-list");
    return;
  }
  if(!dragKey || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
  e.preventDefault();
  const listEl = dropListOf(e);
  if(!listEl) return;
  e.dataTransfer.dropEffect = "move";
  const t = dropTarget(e, listEl);
  clearDropMarks();
  if(t.thumb) t.thumb.classList.add(t.after ? "is-drop-after" : "is-drop-before");
  else (isShown(listEl) ? listEl : listEl.closest(".image-folder"))?.classList.add("is-drop-list");
});

imagesArea.addEventListener("dragleave", (e) => {
  if(!imagesArea.contains(e.relatedTarget)) clearDropMarks();
});

imagesArea.addEventListener("drop", (e) => {
  if(folderDragKey){
    e.preventDefault();
    const f = folderByKey(folderDragKey);
    const target = folderDropOf(e);
    clearDropMarks();
    folderDragKey = null;
    if(f && target !== f.key && !(target && isInside(target, f.key))) moveFolder(f, target);
    return;
  }
  if(!dragKey || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
  const listEl = dropListOf(e);
  if(!listEl) return;
  e.preventDefault();
  const key = dragKey;
  const { index } = dropTarget(e, listEl);
  clearDropMarks();
  const targetFolder = listEl.dataset.folder || null;
  const img = imageByKey(key);
  if(img && groupOf(img) !== targetFolder) moveImageToFolder(key, targetFolder, isShown(listEl) ? index : null);
  else moveImage(key, index);
});

imagesArea.addEventListener("dragend", () => {
  dragKey = null;
  folderDragKey = null;
  clearDropMarks();
  imagesArea.querySelectorAll(".is-dragging").forEach(el => el.classList.remove("is-dragging"));
});

/* ---- Rechte: Rolle + Ampel ---- */
let loadedTrip = null;

/** Ungespeicherte Aenderungen merken - die Speichern-Knoepfe zeigen es mit einem Punkt. */
function setDirty(on){
  dirty = !!on;
  tripForm.classList.toggle("is-dirty", dirty);
}

/** Felder sperren oder freigeben - beim Laden und bei jedem Wechsel der Ampel. */
function applyAccess(){
  // Bearbeiten nur mit Ampel Gruen UND wenn der Server diese Reise freigibt
  // (eigene, nicht vergangene Reise bzw. Admin). Neue Reise: Erfassen-Recht.
  readOnly = !canWrite() || (!!loadedTrip && !loadedTrip.canEdit);
  document.body.classList.toggle("is-readonly", readOnly);
  tripForm.classList.toggle("is-readonly", readOnly);
  tripForm.querySelectorAll("input, textarea, select").forEach(el => { el.disabled = readOnly; });
  cancelBtn.textContent = readOnly ? "Schliessen" : "Zur Übersicht";
  deleteTripBtn.hidden = readOnly || !loadedTrip;
  if(loadedTrip){
    const hint = !currentUser ? " – ohne Anmeldung: nur ansehen."
      : !loadedTrip.canEdit ? (loadedTrip.phase === "past" ? " – vergangene Reise: nur ansehen." : " – Reise eines anderen Benutzers: nur ansehen.")
      : viewOnly ? " – Ampel Rot: nur Sicht." : ".";
    tripOwnerInfo.textContent = `Erfasst von ${loadedTrip.createdByName || "unbekannt"}${hint}`;
    tripOwnerInfo.hidden = false;
  }
  if(readOnly && Picker && document.getElementById("pickDialog").open) document.getElementById("pickDialog").close();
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
  if(viewOnly && !tripId){ setDirty(false); backToOverview(); return; }
  if(viewOnly && dirty){
    // Verworfene Aenderungen: gespeicherten Stand neu laden (Ampel bleibt Rot).
    setDirty(false);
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
    workingImages = (trip.images || []).map(i => ({ key: i.id, id: i.id, name: i.name, url: i.url, hasScene: !!i.hasScene,
      hasOriginal: !!i.hasOriginal, originalName: i.originalName || null, createdAt: i.createdAt || undefined,
      folderKey: i.folderId || null }));
    workingFolders = (trip.folders || []).map(f => ({ key: f.id, id: f.id, parentKey: f.parentId || null, name: f.name }));
    workingStations = (trip.stations || []).map(fromServer);
    favoriteKey = trip.favoriteStationId || null;
    openStationKey = favoriteKey;          // Favorit ist beim Oeffnen gleich offen
  }else{
    detailHeading.textContent = "Neue Reise";
    document.title = "Travelfy – Neue Reise";
  }
  applyAccess();
  setDirty(false);
  if(!readOnly) tripNameInput.focus();
}

/* ---- Speichern: Knopf in jedem Block (Allgemein und jeder Eintrag) ----
   Speichert immer die ganze Reise und bleibt auf der Seite. */
let saving = false;
async function saveTrip(btn){
  if(readOnly || saving) return;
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

  saving = true;
  const buttons = () => [...tripForm.querySelectorAll("[data-save]")];
  buttons().forEach(b => { b.disabled = true; });
  if(btn) btn.textContent = "Speichert…";
  // Eingetippt, aber noch nicht hinzugefuegt: trotzdem mitspeichern.
  takePendingCategory();
  await takePendingStation();
  await Promise.all(pendingImageReads);
  await uploadQueue;     // laufende Sofort-Speicherungen abwarten (sonst doppelt)

  const name = tripNameInput.value.trim();
  const ok = await guard(async () => {
    if(!tripId) await createTripNow();          // neue Reise samt Eintraegen
    // noch vorgemerkte Bilder (z. B. nach einem Fehler) jetzt einzeln speichern
    workingImages.filter(i => i.isNew && !i.saving && i.dataUrl).forEach(i => storeImageNow(i, null, "Bild"));
    await uploadQueue;
    const saved = await API.put(`/trips/${enc(tripId)}`, tripPayload());
    workingStations.forEach((st, i) => { if(!st.id && saved.stations[i]) st.id = saved.stations[i].id; });
    if(loadedTrip) loadedTrip = { ...loadedTrip, ...saved, canEdit: loadedTrip.canEdit };
    if(workingImages.some(i => i.isNew)) throw new Error("Nicht alle Bilder konnten gespeichert werden – bitte erneut versuchen.");
  });
  saving = false;
  buttons().forEach(b => { b.disabled = false; b.textContent = b.dataset.label || "Speichern"; });
  if(!ok) return;
  setDirty(false);
  showStatus(`Reise „${name}“ gespeichert.`, "success");
  if(btn && btn.isConnected){
    btn.textContent = "✓ Gespeichert";
    setTimeout(() => { if(!saving) btn.textContent = btn.dataset.label || "Speichern"; }, 1800);
  }
}

// Enter in einem Feld oder der Knopf im Block "Allgemein"
tripForm.addEventListener("submit", (e) => {
  e.preventDefault();
  saveTrip(e.submitter && e.submitter.matches("[data-save]") ? e.submitter : null);
});

/* ---- Loeschen ---- */
deleteTripBtn.addEventListener("click", async () => {
  if(!tripId) return;
  if(!window.confirm(`Reise "${tripNameInput.value}" unwiderruflich löschen?`)) return;
  const ok = await guard(() => API.del(`/trips/${enc(tripId)}`));
  if(ok){
    setDirty(false);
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
