"use strict";

/* =========================================================================
   Ferien-Illustrationen fuer den Kopfbereich der Detailseite.

   Hat eine Reise noch kein Bild, zeigt der Kopfbereich eine selbst gezeichnete
   Szene passend zur Reiseart (Strand, Berge, Stadt, Schiff, Zelt, Strasse,
   Wellness, Kultur, sonst Flugzeug ueber Huegeln). Alles ist SVG im Code -
   keine fremden Bilder, keine Lizenzfragen, laedt sofort.

   Ferien.kind(reiseart)       -> "beach" | "mountains" | ... (Szene)
   Ferien.emoji(reiseart)      -> passendes Symbol fuer Kacheln und Schilder
   Ferien.sceneUrl(reiseart)   -> data:-URL der Szene (1600 x 600)
   ========================================================================= */
const Ferien = (() => {
  const KINDS = [
    ["beach", /strand|meer|bade|insel|küste|kueste|sommer/],
    ["ski", /ski|winter|schnee/],
    ["mountains", /berg|wander|alpen|abenteuer|trekking|klettern/],
    ["ship", /kreuz|schiff|boot|segel|fluss/],
    ["camping", /camp|zelt|wohnmobil/],
    ["road", /road|rund|auto|motorrad|velo|fahrrad/],
    ["wellness", /wellness|spa|therme|erholung/],
    ["culture", /kultur|museum|geschicht|antik/],
    ["city", /stadt|städte|staedte|geschäft|geschaeft|business|metropole/],
  ];
  const EMOJI = {
    beach: "🏖️", ski: "⛷️", mountains: "⛰️", ship: "🚢", camping: "⛺",
    road: "🚗", wellness: "🧖", culture: "🏛️", city: "🏙️", travel: "✈️",
  };

  function kind(category){
    const c = String(category || "").toLowerCase();
    for(const [k, re] of KINDS) if(re.test(c)) return k;
    return "travel";
  }

  const grad = (id, stops, x2 = 0, y2 = 1) =>
    `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">` +
    stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("") + `</linearGradient>`;

  const cloud = (x, y, s = 1, o = 0.9) =>
    `<g fill="#fff" opacity="${o}" transform="translate(${x} ${y}) scale(${s})">` +
    `<ellipse cx="0" cy="0" rx="70" ry="28"/><ellipse cx="-50" cy="8" rx="45" ry="22"/><ellipse cx="55" cy="6" rx="50" ry="24"/><ellipse cx="10" cy="-18" rx="45" ry="26"/></g>`;

  const palm = (x, y, s = 1) =>
    `<g transform="translate(${x} ${y}) scale(${s})">` +
    `<path d="M0 0 C 10 -80 20 -160 40 -230" stroke="#6b4a2b" stroke-width="16" fill="none" stroke-linecap="round"/>` +
    `<g fill="#2f7d4f">` +
    `<path d="M40 -230 C 0 -260 -60 -250 -100 -215 C -55 -235 -10 -230 40 -225z"/>` +
    `<path d="M40 -230 C 80 -270 150 -260 190 -220 C 140 -240 90 -235 40 -225z"/>` +
    `<path d="M40 -230 C 10 -200 -20 -160 -30 -120 C -5 -165 20 -195 42 -222z"/>` +
    `<path d="M40 -230 C 75 -200 110 -165 120 -125 C 90 -170 65 -200 38 -222z"/>` +
    `<path d="M40 -230 C 30 -280 60 -310 95 -320 C 70 -295 55 -265 45 -228z"/></g></g>`;

  const pine = (x, y, s = 1, c = "#24553a") =>
    `<g transform="translate(${x} ${y}) scale(${s})" fill="${c}">` +
    `<rect x="-6" y="-10" width="12" height="30" fill="#5b3d22"/>` +
    `<path d="M0 -150 L 45 -70 L 22 -70 L 60 -10 L -60 -10 L -22 -70 L -45 -70 Z"/></g>`;

  const SCENES = {
    beach: () =>
      `<defs>${grad("sky", [[0, "#5ec4f0"], [0.7, "#bfe9f7"], [1, "#ffe1b3"]])}${grad("sea", [[0, "#1d9fc4"], [1, "#0b6e9b"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="1230" cy="150" r="80" fill="#ffd34d"/><circle cx="1230" cy="150" r="115" fill="#ffd34d" opacity=".25"/>` +
      cloud(320, 120, 1.1) + cloud(780, 80, .8, .8) +
      `<rect y="350" width="1600" height="120" fill="url(#sea)"/>` +
      `<path d="M0 372 q 50 -12 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0" stroke="#e6f7fd" stroke-width="5" fill="none" opacity=".7"/>` +
      `<path d="M0 450 C 300 420 600 470 900 445 S 1400 430 1600 455 L1600 600 L0 600Z" fill="#f4d79b"/>` +
      `<path d="M0 480 C 400 460 800 500 1200 480 S 1500 470 1600 485 L1600 600 L0 600Z" fill="#ecc57d"/>` +
      palm(1380, 500, 1) + palm(1500, 520, .7) +
      `<g transform="translate(240 470)"><path d="M0 0 L 60 -90 L 120 0Z" fill="#e8554e"/><path d="M60 -90 L 60 10" stroke="#7a4b2a" stroke-width="5"/></g>`,

    mountains: () =>
      `<defs>${grad("sky", [[0, "#7cc4f5"], [1, "#e4f4ff"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="300" cy="140" r="65" fill="#fff3b0"/>` + cloud(1150, 110, 1) + cloud(700, 160, .7, .8) +
      `<path d="M0 420 L 260 170 L 430 330 L 640 120 L 900 380 L 1100 190 L 1350 360 L 1600 210 L1600 600 L0 600Z" fill="#7d93b5"/>` +
      `<path d="M260 170 L 320 228 L 290 240 L 260 220 L 230 242 L 205 225Z M640 120 L 712 190 L 680 205 L 645 185 L 610 210 L 585 180Z M1100 190 L 1160 245 L 1130 255 L 1100 238 L 1068 258 L 1045 240Z" fill="#fff"/>` +
      `<path d="M0 470 L 300 300 L 520 430 L 800 270 L 1050 440 L 1300 320 L 1600 450 L1600 600 L0 600Z" fill="#4f7a5e"/>` +
      `<path d="M0 520 C 400 480 800 540 1200 500 S 1500 490 1600 510 L1600 600 L0 600Z" fill="#6aa66f"/>` +
      pine(150, 540, 1) + pine(230, 555, .8) + pine(1400, 545, 1.1) + pine(1490, 560, .85) + pine(1320, 565, .7),

    ski: () =>
      `<defs>${grad("sky", [[0, "#4f8fd8"], [1, "#d8ecff"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="1300" cy="130" r="60" fill="#fff8cf"/>` + cloud(400, 110, .9) +
      `<path d="M0 400 L 300 150 L 520 330 L 780 100 L 1050 360 L 1280 180 L 1600 390 L1600 600 L0 600Z" fill="#e9f2fb"/>` +
      `<path d="M300 150 L 420 250 L 360 245 L 300 210 L 250 245 L 190 240Z M780 100 L 900 210 L 830 205 L 780 170 L 720 210 L 660 200Z" fill="#c6d7ea"/>` +
      `<path d="M0 460 C 400 420 800 480 1200 440 S 1500 430 1600 450 L1600 600 L0 600Z" fill="#ffffff"/>` +
      pine(160, 520, 1, "#2e5f48") + pine(250, 535, .8, "#2e5f48") + pine(1420, 525, 1, "#2e5f48") +
      `<path d="M600 540 C 700 500 800 470 900 420" stroke="#e8554e" stroke-width="6" fill="none" stroke-dasharray="14 10"/>`,

    ship: () =>
      `<defs>${grad("sky", [[0, "#ff9a62"], [0.55, "#ffd29a"], [1, "#ffe9c9"]])}${grad("sea", [[0, "#2a7fb8"], [1, "#0d3f6e"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="800" cy="330" r="110" fill="#ffe08a"/>` + cloud(300, 140, 1, .7) + cloud(1300, 120, .9, .7) +
      `<rect y="360" width="1600" height="240" fill="url(#sea)"/>` +
      `<rect x="690" y="372" width="220" height="10" fill="#ffe08a" opacity=".6"/><rect x="730" y="400" width="140" height="7" fill="#ffe08a" opacity=".45"/>` +
      `<g transform="translate(1050 360)"><path d="M-260 0 L 260 0 L 220 60 L -230 60Z" fill="#f5f7fa"/><rect x="-200" y="-55" width="360" height="55" fill="#ffffff"/>` +
      `<rect x="-150" y="-100" width="250" height="45" fill="#f0f3f7"/><rect x="40" y="-150" width="40" height="50" fill="#d9483b"/>` +
      `<g fill="#3b6ea5">${Array.from({ length: 9 }, (_, i) => `<circle cx="${-180 + i * 40}" cy="-28" r="7"/>`).join("")}</g>` +
      `<path d="M-260 0 L 260 0" stroke="#d9483b" stroke-width="8"/></g>`,

    camping: () =>
      `<defs>${grad("sky", [[0, "#0e1b3d"], [1, "#3a4f86"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<g fill="#fff">${Array.from({ length: 70 }, (_, i) => `<circle cx="${(i * 233) % 1600}" cy="${(i * 97) % 320}" r="${i % 3 === 0 ? 2.4 : 1.4}" opacity="${0.5 + (i % 4) / 8}"/>`).join("")}</g>` +
      `<circle cx="1300" cy="120" r="55" fill="#f6f1d3"/><circle cx="1322" cy="108" r="50" fill="#1b2b57"/>` +
      `<path d="M0 420 C 300 360 600 430 900 390 S 1400 360 1600 410 L1600 600 L0 600Z" fill="#1f3b2d"/>` +
      `<path d="M0 480 C 400 450 800 500 1200 470 S 1500 465 1600 480 L1600 600 L0 600Z" fill="#2c5240"/>` +
      pine(140, 470, 1.3, "#142a20") + pine(260, 480, 1, "#142a20") + pine(1450, 470, 1.4, "#142a20") + pine(1340, 485, 1, "#142a20") +
      `<g transform="translate(720 500)"><path d="M0 0 L 140 -170 L 280 0Z" fill="#f2a541"/><path d="M140 -170 L 140 0 L 105 0Z" fill="#c97d22"/><path d="M118 0 L 140 -60 L 162 0Z" fill="#3a2a14"/></g>` +
      `<g transform="translate(1110 505)"><path d="M-30 0 L 30 0" stroke="#6b4a2b" stroke-width="10"/><path d="M0 -10 C -25 -40 -5 -60 0 -85 C 10 -60 30 -40 0 -10Z" fill="#ffb03a"/><path d="M0 -12 C -10 -30 0 -42 2 -55 C 8 -40 14 -30 0 -12Z" fill="#ffe27a"/></g>`,

    road: () =>
      `<defs>${grad("sky", [[0, "#ffb36b"], [1, "#ffe7c2"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="800" cy="300" r="120" fill="#ffd36a" opacity=".85"/>` + cloud(300, 120, .9, .8) + cloud(1250, 150, 1, .8) +
      `<path d="M0 330 L 300 220 L 520 300 L 760 200 L 1000 310 L 1250 230 L 1600 320 L1600 600 L0 600Z" fill="#c97b52"/>` +
      `<path d="M0 360 L1600 360 L1600 600 L0 600Z" fill="#e6b47a"/>` +
      `<path d="M760 360 L 840 360 L 1200 600 L 400 600Z" fill="#4a4a4f"/>` +
      `<path d="M800 370 L 800 395 M 800 420 L 800 460 M 800 495 L 800 560" stroke="#ffe27a" stroke-width="10"/>` +
      `<g transform="translate(250 470)" fill="#2f7d4f"><rect x="-8" y="-90" width="16" height="90" rx="8"/><rect x="-40" y="-70" width="14" height="40" rx="7"/><rect x="-40" y="-40" width="36" height="12" rx="6"/></g>` +
      `<g transform="translate(1380 480)" fill="#2f7d4f"><rect x="-9" y="-110" width="18" height="110" rx="9"/><rect x="22" y="-80" width="14" height="45" rx="7"/><rect x="8" y="-45" width="28" height="12" rx="6"/></g>`,

    wellness: () =>
      `<defs>${grad("sky", [[0, "#cde8f2"], [1, "#f6efe6"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="1250" cy="160" r="70" fill="#ffe6b0"/>` + cloud(400, 140, 1, .85) +
      `<rect y="380" width="1600" height="220" fill="#9fd3cf"/>` +
      `<g fill="none" stroke="#e8f6f5" stroke-width="4" opacity=".8"><ellipse cx="800" cy="470" rx="180" ry="30"/><ellipse cx="800" cy="470" rx="290" ry="50"/><ellipse cx="800" cy="470" rx="400" ry="72"/></g>` +
      `<g transform="translate(800 470)"><ellipse cx="0" cy="-10" rx="120" ry="38" fill="#8b8f96"/><ellipse cx="0" cy="-70" rx="90" ry="30" fill="#a3a7ad"/><ellipse cx="0" cy="-120" rx="62" ry="24" fill="#b9bdc2"/><ellipse cx="0" cy="-158" rx="38" ry="16" fill="#cdd0d4"/></g>` +
      `<g transform="translate(250 420)" fill="#e8a3b6"><circle cx="0" cy="0" r="22"/><circle cx="30" cy="10" r="18"/><circle cx="-26" cy="12" r="16"/></g>`,

    culture: () =>
      `<defs>${grad("sky", [[0, "#7fb6e6"], [1, "#f4e6c8"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="1280" cy="140" r="65" fill="#fff0b0"/>` + cloud(350, 120, 1) +
      `<path d="M0 470 C 400 440 800 480 1200 455 S 1500 450 1600 465 L1600 600 L0 600Z" fill="#d9bf8a"/>` +
      `<g transform="translate(800 470)" fill="#f3ead6">` +
      `<path d="M-330 -250 L 0 -340 L 330 -250Z"/><rect x="-340" y="-250" width="680" height="30"/>` +
      Array.from({ length: 7 }, (_, i) => `<rect x="${-300 + i * 95}" y="-215" width="44" height="190" rx="6"/>`).join("") +
      `<rect x="-360" y="-25" width="720" height="25"/></g>` +
      `<g transform="translate(800 470)" fill="#d8ccb2">` + Array.from({ length: 7 }, (_, i) => `<rect x="${-288 + i * 95}" y="-215" width="8" height="190"/>`).join("") + `</g>`,

    city: () =>
      `<defs>${grad("sky", [[0, "#2f3d7a"], [0.6, "#e07a6a"], [1, "#ffcf8a"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="1180" cy="300" r="90" fill="#ffd27a" opacity=".9"/>` +
      `<g fill="#2b2f4a">` +
      [[60, 260], [170, 340], [260, 200], [360, 300], [450, 160], [560, 280], [650, 230], [760, 330], [850, 180], [960, 270], [1060, 210], [1170, 320], [1270, 240], [1380, 300], [1480, 190]]
        .map(([x, y], i) => `<rect x="${x}" y="${y}" width="${80 + (i % 3) * 15}" height="${600 - y}"/>`).join("") + `</g>` +
      `<g fill="#ffd98a" opacity=".85">` +
      Array.from({ length: 120 }, (_, i) => { const x = 70 + (i * 131) % 1500, y = 230 + (i * 53) % 330; return `<rect x="${x}" y="${y}" width="10" height="14"/>`; }).join("") + `</g>` +
      `<rect y="560" width="1600" height="40" fill="#1d2036"/>`,

    travel: () =>
      `<defs>${grad("sky", [[0, "#5bb7f0"], [1, "#e9f6ff"]])}</defs>` +
      `<rect width="1600" height="600" fill="url(#sky)"/>` +
      `<circle cx="1320" cy="140" r="70" fill="#ffe38a"/>` + cloud(300, 150, 1.1) + cloud(820, 100, .8, .85) + cloud(1100, 230, .9, .8) +
      `<g transform="translate(620 230) rotate(-12)"><path d="M-120 0 L 140 0 C 170 0 170 22 140 22 L -100 22Z" fill="#ffffff"/>` +
      `<path d="M10 4 L -60 -70 L -30 -70 L 60 4Z M10 18 L -50 80 L -22 80 L 60 18Z" fill="#e6edf5"/><path d="M-110 4 L -140 -40 L -120 -40 L -80 4Z" fill="#e8554e"/>` +
      `<g fill="#5b8fd1">${Array.from({ length: 6 }, (_, i) => `<circle cx="${-40 + i * 28}" cy="10" r="5"/>`).join("")}</g></g>` +
      `<path d="M120 300 C 300 250 420 260 560 248" stroke="#fff" stroke-width="5" fill="none" stroke-dasharray="10 12" opacity=".9"/>` +
      `<path d="M0 470 C 300 410 600 480 900 430 S 1400 420 1600 450 L1600 600 L0 600Z" fill="#7cc18a"/>` +
      `<path d="M0 520 C 400 490 800 540 1200 505 S 1500 500 1600 515 L1600 600 L0 600Z" fill="#5aa86c"/>`,
  };

  function sceneUrl(category){
    const k = kind(category);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 600" preserveAspectRatio="xMidYMid slice">${SCENES[k]()}</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  return { kind, emoji: (category) => EMOJI[kind(category)], sceneUrl };
})();
