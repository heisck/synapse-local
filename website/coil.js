// The tour coil: screenshot tiles on a spring that turns past the camera as you scroll.
// Each station (a feature) comes to rest at the front, opens up so its screenshot can be read,
// and its caption fades in beside it. Geometry and timing follow the Synapse landing page's helix.
// Without script, with reduced motion, or on a short landscape screen, the page stays a plain list.
(() => {
  const tour = document.getElementById("tour");
  const header = document.querySelector(".top");
  if (!tour) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  const TAU = Math.PI * 2;
  const CFG = { turns: 3, tilesPerTurn: 7, gap: 0.16, aspect: 0.625, diameterOverHeight: 0.85, maxWidthFrac: 0.34, perspectiveOverHeight: 2.6, pad: 40 };
  const VISIBLE_SPAN = (CFG.turns * CFG.tilesPerTurn) / 2 + 1;
  const LEAD = 6;
  const PER_STATION = 1.5; // viewport heights of scroll per station
  const OPEN_PUSH = 160; // how far an open station tile moves toward the camera, in px
  // The coil eases in until ENTRY_END, walks the stations until BODY_END, then holds the last
  // station open so it scrolls away with the page instead of leaving an empty pinned screen.
  const ENTRY_END = 0.15, BODY_END = 0.93;
  const ENTRY_LEAD = VISIBLE_SPAN + 1.5;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a || 1), 0, 1); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;

  // Radius, height and tile size depend on each other through the perspective magnification,
  // so the drawn height is solved by bisection (it grows monotonically with the modelled height).
  function solveGeometry(boxW, boxH, cfg) {
    const perspective = cfg.perspectiveOverHeight * boxH;
    const availH = boxH / 2 - cfg.pad;
    const maxHalfW = (boxW * cfg.maxWidthFrac) / 2;
    const radiusCap = (maxHalfW * perspective) / (perspective + maxHalfW);
    const derive = (h) => {
      const radius = Math.min((cfg.diameterOverHeight * h) / 2, radiusCap);
      const mag = perspective / (perspective - radius);
      const tileW = (Math.hypot(TAU * radius, h / cfg.turns) / cfg.tilesPerTurn) * (1 - cfg.gap);
      return { radius, mag, tileW, tileH: tileW * cfg.aspect };
    };
    const target = availH * 2;
    let lo = 1, hi = target * 4;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      const d = derive(mid);
      if ((mid + d.tileH) * d.mag < target) lo = mid; else hi = mid;
    }
    const height = (lo + hi) / 2;
    const d = derive(height);
    const rise = height / cfg.turns;
    return { perspective, height, ...d, lead: (Math.atan2(rise, TAU * d.radius) * 180) / Math.PI, yStep: rise / cfg.tilesPerTurn, angleStep: TAU / cfg.tilesPerTurn };
  }

  function placeTile(offset, g) {
    const angle = offset * g.angleStep;
    const z = g.radius * Math.cos(angle);
    return { x: g.radius * Math.sin(angle), y: offset * g.yStep, z, yaw: (angle * 180) / Math.PI, depth: (z / g.radius + 1) / 2 };
  }

  // Scroll progress (0..1) to coil phase: ease in from below, walk station to station, hold the last.
  function coilStateAt(progress, first, last) {
    const p = clamp(progress, 0, 1);
    const entryTiles = first + ENTRY_LEAD;
    const bodyRate = (last - first) / (BODY_END - ENTRY_END);
    let phase;
    if (p < ENTRY_END) {
      const slope = (bodyRate * ENTRY_END) / entryTiles;
      const u = p / ENTRY_END;
      phase = -ENTRY_LEAD + entryTiles * ((slope - 2) * u * u * u + (3 - slope) * u * u);
    } else {
      phase = lerp(first, last, Math.min(1, (p - ENTRY_END) / (BODY_END - ENTRY_END)));
    }
    return { phase, intro: 1 - smoothstep(0.012, 0.07, p) };
  }
  const presence = (phase, index) => 1 - smoothstep(0.55, 1.35, Math.abs(phase - index));

  // Build the coil: lead-in tiles, then each station followed by two travel tiles, then lead-out.
  const stations = [...tour.querySelectorAll(".station")];
  const shotOf = (name) => {
    const station = stations.find((s) => s.dataset.shot === name);
    const pic = station.querySelector("picture");
    return { light: pic.querySelector("img").getAttribute("src"), dark: pic.querySelector("source").getAttribute("srcset") };
  };
  const names = stations.map((s) => s.dataset.shot);
  let fill = 2;
  const filler = () => ({ shot: names[fill++ % names.length] });
  const coil = [];
  for (let i = 0; i < LEAD; i++) coil.push(filler());
  stations.forEach((el, s) => {
    coil.push({ shot: names[s], station: el });
    if (s < stations.length - 1) coil.push(filler(), filler());
  });
  for (let i = 0; i < LEAD; i++) coil.push(filler());
  const stationIndex = coil.map((t, i) => (t.station ? i : -1)).filter((i) => i >= 0);

  const view = tour.querySelector(".rig-view");
  const rig = tour.querySelector(".rig");
  const intro = tour.querySelector(".intro");
  const hint = tour.querySelector(".hint");
  const stage = tour.querySelector(".stage");
  let tiles = [];

  function buildTiles() {
    rig.textContent = "";
    tiles = coil.map((t) => {
      const shot = shotOf(t.shot);
      const el = document.createElement("div");
      el.className = "tile";
      el.innerHTML = `<div class="face"><picture><source srcset="${shot.dark}" media="(prefers-color-scheme: dark)"><img src="${shot.light}" alt="" decoding="async" draggable="false"></picture></div><div class="back"></div>`;
      rig.appendChild(el);
      return el;
    });
  }

  let g = null, L = null, ticking = false, active = false;

  function layout() {
    const w = stage.clientWidth, h = stage.clientHeight;
    const stacked = w < 960;
    const cfg = { ...CFG, maxWidthFrac: stacked ? 0.6 : 0.34 };
    g = solveGeometry(w, stacked ? h * 0.5 : h, cfg);
    const centerY = stacked ? h * 0.34 : h / 2;
    const openW = stacked ? Math.min(w * 0.88, 460) : Math.min(w * 0.46, 680);
    const edge = Math.max(20, w * 0.05);
    const column = stacked ? w - edge * 2 : Math.max(200, Math.min(340, (w - openW) / 2 - edge - 48));
    // An open station tile sits in front of the coil and is resized (not scaled) so its
    // screenshot is drawn at full resolution; its size makes it openW wide after perspective.
    const zOpen = g.radius + OPEN_PUSH;
    L = { w, h, stacked, centerY, openTileW: (openW * (g.perspective - zOpen)) / g.perspective };

    view.style.perspective = `${g.perspective}px`;
    view.style.perspectiveOrigin = `50% ${centerY}px`;
    rig.style.top = `${centerY}px`;
    const radius = `${Math.max(6, g.tileW * 0.05).toFixed(1)}px`;
    for (const el of tiles) {
      el.style.width = `${g.tileW}px`;
      el.style.height = `${g.tileH}px`;
      el.style.left = `${-g.tileW / 2}px`;
      el.style.top = `${-g.tileH / 2}px`;
      el.style.borderRadius = radius;
    }
    stations.forEach((el, s) => {
      el.classList.remove("left", "right", "center");
      el.style.left = el.style.right = el.style.top = "";
      el.style.width = `${column}px`;
      if (stacked) {
        el.classList.add("center");
        el.style.left = `${edge}px`;
        el.style.top = `${centerY + (openW * CFG.aspect) / 2 + 92}px`;
      } else {
        const side = s % 2 === 0 ? "left" : "right";
        el.classList.add(side);
        el.style[side] = `${edge}px`;
        el.style.top = "50%";
      }
    });
    tour.style.height = `${Math.round(h * (1 + stations.length * PER_STATION))}px`;
  }

  function frame() {
    ticking = false;
    if (!active) return;
    const total = tour.offsetHeight - stage.clientHeight;
    const progress = total > 0 ? -tour.getBoundingClientRect().top / total : 0;
    const state = coilStateAt(progress, stationIndex[0], stationIndex[stationIndex.length - 1]);

    let focus = 0;
    for (const i of stationIndex) focus = Math.max(focus, presence(state.phase, i));

    tiles.forEach((el, i) => {
      const offset = i - state.phase;
      if (Math.abs(offset) > VISIBLE_SPAN) { el.style.visibility = "hidden"; return; }
      const p = placeTile(offset, g);
      const open = coil[i].station ? presence(state.phase, i) : 0;
      if (coil[i].station) {
        const tw = lerp(g.tileW, L.openTileW, open);
        el.style.width = `${tw.toFixed(1)}px`;
        el.style.height = `${(tw * CFG.aspect).toFixed(1)}px`;
        el.style.left = `${(-tw / 2).toFixed(1)}px`;
        el.style.top = `${((-tw * CFG.aspect) / 2).toFixed(1)}px`;
      }
      const fade = 1 - clamp((Math.abs(offset) - (VISIBLE_SPAN - 2.5)) / 2.5, 0, 1);
      const dim = coil[i].station ? 1 - 0.45 * Math.max(0, focus - open) : 1 - 0.45 * focus;
      el.style.visibility = "visible";
      el.style.opacity = ((0.34 + p.depth * 0.66) * fade * dim).toFixed(3);
      el.style.transform =
        `translate3d(${(p.x * (1 - open)).toFixed(2)}px, ${(p.y * (1 - open)).toFixed(2)}px, ${(p.z + open * OPEN_PUSH).toFixed(2)}px)` +
        ` rotateY(${(p.yaw * (1 - open)).toFixed(2)}deg) rotateZ(${(g.lead * (1 - open)).toFixed(2)}deg)`;
    });

    stations.forEach((el, s) => {
      const t = presence(state.phase, stationIndex[s]);
      el.style.opacity = t.toFixed(3);
      const lift = ((1 - t) * 26).toFixed(1);
      el.style.transform = L.stacked ? `translate3d(0, ${lift}px, 0)` : `translate3d(0, calc(-50% + ${lift}px), 0)`;
    });

    intro.style.opacity = state.intro.toFixed(3);
    intro.style.transform = `translate3d(0, ${(-40 * (1 - state.intro)).toFixed(1)}px, 0)`;
    intro.style.visibility = state.intro < 0.01 ? "hidden" : "visible";
    hint.style.opacity = state.intro.toFixed(3);
    header.classList.toggle("solid", tour.getBoundingClientRect().bottom <= 64);
  }

  const request = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };

  function enable() {
    const tooShort = innerHeight < 520 && innerWidth > innerHeight;
    const want = !reduced.matches && !tooShort;
    if (want === active) { if (active) { layout(); request(); } return; }
    active = want;
    if (active) {
      if (!tiles.length) buildTiles();
      tour.classList.add("is-coil");
      header.classList.remove("solid");
      layout();
      request();
      console.info("[Coil] Tour coil on", { tiles: coil.length, stations: stations.length, width: L.w, height: L.h });
    } else {
      tour.classList.remove("is-coil");
      tour.style.height = "";
      for (const el of stations) { el.removeAttribute("style"); el.classList.remove("left", "right", "center"); }
      intro.removeAttribute("style");
      header.classList.add("solid");
      console.info("[Coil] Tour coil off", { reducedMotion: reduced.matches });
    }
  }

  addEventListener("scroll", request, { passive: true });
  // Phones resize on every address-bar slide; only a width change (rotation) re-solves the coil.
  let lastW = innerWidth, lastH = innerHeight;
  addEventListener("resize", () => {
    const coarse = matchMedia("(pointer: coarse)").matches;
    if (coarse && innerWidth === lastW && Math.abs(innerHeight - lastH) < 160) return;
    lastW = innerWidth; lastH = innerHeight;
    enable();
  });
  reduced.addEventListener("change", enable);
  enable();
})();
