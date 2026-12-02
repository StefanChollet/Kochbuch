/* Travelfy - Karte (OpenStreetMap) ohne fremde Bibliothek.

   Karte.create(element, { data, editable, onChange }) zeichnet eine
   verschiebbare, zoombare Karte mit Kacheln von tile.openstreetmap.org,
   nummerierten Orten und - wenn gewuenscht - einer Route (Linie von Ort zu
   Ort in der Reihenfolge der Liste).

   data = { places: [{ name, lat, lng }], route: true|false, view?: { lat, lng, zoom } }

   Bearbeiten (editable): Klick in die Karte setzt einen Ort, die Suche
   (nominatim.openstreetmap.org - es geht nur der Suchbegriff hin) findet
   Orte, die Liste darunter benennt, ordnet und entfernt sie. onChange(data)
   meldet jede inhaltliche Aenderung; Verschieben/Zoomen merkt sich den
   Ausschnitt ohne Aenderungsmeldung.

   Rueckgabe: { getData(), setEditable(bool), refresh(), destroy() } */
"use strict";

const Karte = (() => {
  const TILE = 256;
  const MIN_ZOOM = 2, MAX_ZOOM = 18;
  const TILE_URL = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  const SEARCH_URL = "https://nominatim.openstreetmap.org/search";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* Web-Mercator: Breite/Laenge <-> Pixel auf der Weltkarte der Zoomstufe z */
  function project(lat, lng, z){
    const size = TILE * 2 ** z;
    const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180);
    return { x: (lng + 180) / 360 * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size };
  }
  function unproject(x, y, z){
    const size = TILE * 2 ** z;
    const n = Math.PI - 2 * Math.PI * y / size;
    return { lat: 180 / Math.PI * Math.atan(Math.sinh(n)), lng: x / size * 360 - 180 };
  }

  function create(root, options = {}){
    let editable = !!options.editable;
    const onChange = options.onChange || (() => {});
    const src = options.data || {};
    const data = {
      places: (src.places || []).map(p => ({ name: String(p.name || ""), lat: +p.lat, lng: +p.lng })),
      route: src.route !== false,
      view: src.view ? { ...src.view } : null
    };
    let center, zoom;

    root.classList.add("karte");
    root.innerHTML = `
      <div class="karte-search" data-edit>
        <input type="search" class="karte-search-input" placeholder="Ort suchen, z. B. „Florenz“" aria-label="Ort auf der Karte suchen">
        <button type="button" class="btn btn-secondary btn-small karte-search-btn">Suchen</button>
        <ul class="karte-results" hidden></ul>
      </div>
      <div class="karte-map" tabindex="0" aria-label="Karte – ziehen zum Verschieben, Mausrad oder + / − zum Zoomen">
        <div class="karte-tiles"></div>
        <svg class="karte-overlay" aria-hidden="true"></svg>
        <div class="karte-pins"></div>
        <div class="karte-zoom">
          <button type="button" data-zoom="1" aria-label="Hineinzoomen">+</button>
          <button type="button" data-zoom="-1" aria-label="Herauszoomen">−</button>
          <button type="button" data-fit aria-label="Alle Orte zeigen" title="Alle Orte zeigen">⤢</button>
        </div>
        <div class="karte-hint" data-edit>Klick in die Karte setzt einen Ort</div>
        <div class="karte-attrib">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>-Mitwirkende</div>
      </div>
      <div class="karte-places">
        <label class="karte-route" data-edit><input type="checkbox" class="karte-route-input"> Orte als Route verbinden</label>
        <ol class="karte-list"></ol>
      </div>`;
    const mapEl = root.querySelector(".karte-map");
    const tilesEl = root.querySelector(".karte-tiles");
    const svg = root.querySelector(".karte-overlay");
    const pinsEl = root.querySelector(".karte-pins");
    const listEl = root.querySelector(".karte-list");
    const routeInput = root.querySelector(".karte-route-input");
    const searchInput = root.querySelector(".karte-search-input");
    const resultsEl = root.querySelector(".karte-results");
    const tiles = new Map();      // "z/x/y" -> img

    const size = () => ({ w: mapEl.clientWidth || 600, h: mapEl.clientHeight || 360 });

    /** Ausschnitt so waehlen, dass alle Orte sichtbar sind (ohne Orte: Mitteleuropa). */
    function fit(){
      const { w, h } = size();
      if(!data.places.length){ center = { lat: 47, lng: 9 }; zoom = 4; return; }
      if(data.places.length === 1){ center = { lat: data.places[0].lat, lng: data.places[0].lng }; zoom = 11; return; }
      for(let z = MAX_ZOOM - 3; z >= MIN_ZOOM; z--){
        const pts = data.places.map(p => project(p.lat, p.lng, z));
        const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
        if(Math.max(...xs) - Math.min(...xs) < w - 80 && Math.max(...ys) - Math.min(...ys) < h - 80){
          zoom = z;
          center = unproject((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, z);
          return;
        }
      }
      zoom = MIN_ZOOM; center = { lat: 30, lng: 0 };
    }

    function rememberView(){ data.view = { lat: +center.lat.toFixed(6), lng: +center.lng.toFixed(6), zoom }; }

    /* ---- Zeichnen ---- */
    function draw(){
      const { w, h } = size();
      const c = project(center.lat, center.lng, zoom);
      const ox = c.x - w / 2, oy = c.y - h / 2;      // Weltpixel links oben
      const n = 2 ** zoom;
      const wanted = new Set();
      const x0 = Math.floor(ox / TILE), x1 = Math.floor((ox + w) / TILE);
      const y0 = Math.max(0, Math.floor(oy / TILE)), y1 = Math.min(n - 1, Math.floor((oy + h) / TILE));
      for(let tx = x0; tx <= x1; tx++){
        for(let ty = y0; ty <= y1; ty++){
          const wx = ((tx % n) + n) % n;              // um die Welt herum
          const key = `${zoom}/${tx}/${ty}`;
          wanted.add(key);
          let img = tiles.get(key);
          if(!img){
            img = document.createElement("img");
            img.alt = "";
            img.draggable = false;
            img.decoding = "async";
            img.referrerPolicy = "strict-origin";    // OSM verlangt einen Referer (nur der Ursprung)
            img.src = TILE_URL(zoom, wx, ty);
            tiles.set(key, img);
            tilesEl.appendChild(img);
          }
          img.style.transform = `translate(${Math.round(tx * TILE - ox)}px, ${Math.round(ty * TILE - oy)}px)`;
        }
      }
      for(const [key, img] of tiles){ if(!wanted.has(key)){ img.remove(); tiles.delete(key); } }

      // Route und Orte
      const pts = data.places.map(p => { const q = project(p.lat, p.lng, zoom); return { x: q.x - ox, y: q.y - oy }; });
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
      svg.innerHTML = data.route && pts.length > 1
        ? `<polyline points="${pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}" class="karte-line-casing"/>
           <polyline points="${pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}" class="karte-line"/>`
        : "";
      pinsEl.innerHTML = pts.map((p, i) => `
        <div class="karte-pin" data-x="${p.x.toFixed(1)}" data-y="${p.y.toFixed(1)}" title="${esc(data.places[i].name || `Ort ${i + 1}`)}">
          <span class="karte-pin-dot">${i + 1}</span>
          ${data.places[i].name ? `<span class="karte-pin-label">${esc(data.places[i].name)}</span>` : ""}
        </div>`).join("");
      // Position per CSSOM (Inline-Stile im HTML verbietet die Sicherheitsrichtlinie)
      pinsEl.querySelectorAll(".karte-pin").forEach(el => { el.style.transform = `translate(${el.dataset.x}px, ${el.dataset.y}px)`; });
    }

    function renderList(){
      routeInput.checked = data.route;
      root.querySelectorAll("[data-edit]").forEach(el => { el.hidden = !editable; });
      listEl.innerHTML = data.places.map((p, i) => editable ? `
        <li data-i="${i}">
          <span class="karte-list-nr">${i + 1}</span>
          <input type="text" class="karte-list-name" value="${esc(p.name)}" maxlength="80" aria-label="Name von Ort ${i + 1}" placeholder="Ort ${i + 1}">
          <button type="button" class="btn btn-icon" data-move="-1" aria-label="Ort ${i + 1} nach oben"${i === 0 ? " disabled" : ""}>↑</button>
          <button type="button" class="btn btn-icon" data-move="1" aria-label="Ort ${i + 1} nach unten"${i === data.places.length - 1 ? " disabled" : ""}>↓</button>
          <button type="button" class="btn btn-icon" data-remove aria-label="Ort ${i + 1} entfernen">✕</button>
        </li>` : `
        <li data-i="${i}"><button type="button" class="karte-list-go" data-go="${i}"><span class="karte-list-nr">${i + 1}</span>${esc(p.name || `Ort ${i + 1}`)}</button></li>`
      ).join("") || (editable ? `<li class="karte-list-empty">Noch keine Orte – in die Karte klicken oder oben suchen.</li>` : "");
    }

    function changed(){ renderList(); draw(); onChange(getData()); }

    function addPlace(lat, lng, name){
      data.places.push({ name: name || "", lat: +lat.toFixed(6), lng: +lng.toFixed(6) });
      changed();
      // neuen Namen gleich eintippen koennen
      if(!name) listEl.querySelector(`li[data-i="${data.places.length - 1}"] .karte-list-name`)?.focus();
    }

    /* ---- Bedienung: Ziehen, Zoomen, Klicken ---- */
    let drag = null;
    mapEl.addEventListener("pointerdown", (e) => {
      if(e.button !== 0 || e.target.closest(".karte-zoom, .karte-attrib")) return;
      const c = project(center.lat, center.lng, zoom);
      drag = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, moved: false, id: e.pointerId };
      mapEl.setPointerCapture(e.pointerId);
    });
    mapEl.addEventListener("pointermove", (e) => {
      if(!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if(!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      mapEl.classList.add("is-panning");
      center = unproject(drag.cx - dx, drag.cy - dy, zoom);
      draw();
    });
    const endDrag = (e) => {
      if(!drag || e.pointerId !== drag.id) return;
      const wasClick = !drag.moved;
      drag = null;
      mapEl.classList.remove("is-panning");
      if(wasClick && editable && e.type === "pointerup"){
        const r = mapEl.getBoundingClientRect();
        const { w, h } = size();
        const c = project(center.lat, center.lng, zoom);
        const p = unproject(c.x - w / 2 + (e.clientX - r.left), c.y - h / 2 + (e.clientY - r.top), zoom);
        addPlace(p.lat, p.lng, "");
      }else rememberView();
    };
    mapEl.addEventListener("pointerup", endDrag);
    mapEl.addEventListener("pointercancel", endDrag);

    /** Zoomstufe aendern; der Punkt unter (px, py) bleibt stehen. */
    function zoomBy(delta, px, py){
      const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom + delta));
      if(z === zoom) return;
      const { w, h } = size();
      px ??= w / 2; py ??= h / 2;
      const c = project(center.lat, center.lng, zoom);
      const anchor = unproject(c.x - w / 2 + px, c.y - h / 2 + py, zoom);
      const a2 = project(anchor.lat, anchor.lng, z);
      center = unproject(a2.x - px + w / 2, a2.y - py + h / 2, z);
      zoom = z;
      rememberView();
      draw();
    }
    let wheelLock = 0;
    mapEl.addEventListener("wheel", (e) => {
      e.preventDefault();
      const now = Date.now();
      if(now - wheelLock < 180) return;      // ein Schritt je Raste
      wheelLock = now;
      const r = mapEl.getBoundingClientRect();
      zoomBy(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    mapEl.addEventListener("dblclick", (e) => {
      if(e.target.closest(".karte-zoom")) return;
      const r = mapEl.getBoundingClientRect();
      zoomBy(1, e.clientX - r.left, e.clientY - r.top);
    });
    mapEl.addEventListener("keydown", (e) => {
      const step = 80;
      const c = project(center.lat, center.lng, zoom);
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if(moves[e.key]){ e.preventDefault(); center = unproject(c.x + moves[e.key][0], c.y + moves[e.key][1], zoom); rememberView(); draw(); }
      else if(e.key === "+" || e.key === "="){ e.preventDefault(); zoomBy(1); }
      else if(e.key === "-"){ e.preventDefault(); zoomBy(-1); }
    });
    root.querySelector(".karte-zoom").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if(!b) return;
      if(b.hasAttribute("data-fit")){ fit(); rememberView(); draw(); }
      else zoomBy(Number(b.dataset.zoom));
    });

    /* ---- Liste der Orte ---- */
    listEl.addEventListener("input", (e) => {
      if(!e.target.classList.contains("karte-list-name")) return;
      const i = Number(e.target.closest("li").dataset.i);
      data.places[i].name = e.target.value;
      draw();
      onChange(getData());
    });
    listEl.addEventListener("click", (e) => {
      const li = e.target.closest("li[data-i]");
      if(!li) return;
      const i = Number(li.dataset.i);
      if(e.target.closest("[data-go]")){
        center = { lat: data.places[i].lat, lng: data.places[i].lng };
        if(zoom < 10) zoom = 12;
        draw();
        return;
      }
      if(!editable) return;
      const mv = e.target.closest("[data-move]");
      if(mv){
        const j = i + Number(mv.dataset.move);
        if(j < 0 || j >= data.places.length) return;
        [data.places[i], data.places[j]] = [data.places[j], data.places[i]];
        changed();
        listEl.querySelector(`li[data-i="${j}"] [data-move="${mv.dataset.move}"]`)?.focus();
      }else if(e.target.closest("[data-remove]")){
        data.places.splice(i, 1);
        changed();
      }
    });
    routeInput.addEventListener("change", () => { data.route = routeInput.checked; draw(); onChange(getData()); });

    /* ---- Ortssuche (Nominatim) ---- */
    async function search(){
      const q = searchInput.value.trim();
      if(!q) return;
      resultsEl.hidden = false;
      resultsEl.innerHTML = `<li class="karte-results-info">Suche …</li>`;
      try{
        const url = `${SEARCH_URL}?format=jsonv2&limit=6&accept-language=de&q=${encodeURIComponent(q)}`;
        const res = await fetch(url, { referrerPolicy: "strict-origin", credentials: "omit" });
        if(!res.ok) throw new Error(`HTTP ${res.status}`);
        const hits = await res.json();
        resultsEl.innerHTML = hits.map((h, i) => `<li><button type="button" data-hit="${i}">${esc(h.display_name)}</button></li>`).join("")
          || `<li class="karte-results-info">Nichts gefunden.</li>`;
        resultsEl._hits = hits;
      }catch(err){
        resultsEl.innerHTML = `<li class="karte-results-info">Suche nicht möglich (${esc(err.message)}).</li>`;
      }
    }
    root.querySelector(".karte-search-btn").addEventListener("click", search);
    searchInput.addEventListener("keydown", (e) => { if(e.key === "Enter"){ e.preventDefault(); search(); } if(e.key === "Escape") resultsEl.hidden = true; });
    resultsEl.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-hit]");
      if(!b) return;
      const h = resultsEl._hits[Number(b.dataset.hit)];
      resultsEl.hidden = true;
      searchInput.value = "";
      const lat = Number(h.lat), lng = Number(h.lon);
      center = { lat, lng };
      zoom = Math.max(zoom, 10);
      rememberView();
      addPlace(lat, lng, String(h.name || h.display_name.split(",")[0]).slice(0, 80));
    });

    function getData(){
      return { places: data.places.map(p => ({ ...p })), route: data.route, ...(data.view ? { view: { ...data.view } } : {}) };
    }

    // Start: gespeicherter Ausschnitt, sonst alle Orte
    if(data.view){ center = { lat: data.view.lat, lng: data.view.lng }; zoom = data.view.zoom; } else fit();
    renderList();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => draw()) : null;
    ro?.observe(mapEl);
    draw();

    return {
      getData,
      setEditable(on){ editable = !!on; renderList(); },
      refresh(){ draw(); },
      destroy(){ ro?.disconnect(); root.innerHTML = ""; }
    };
  }

  return { create, project, unproject };
})();
