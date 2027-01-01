(() => {
'use strict';

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const KEYS = { spots: 'lakebook.spots.v1', cal: 'lakebook.cal.v1', backup: 'lakebook.backup.v1', hints: 'lakebook.hints.v1', custom: 'lakebook.custom.v1' };

let toastTimer;
function toast(msg, ms = 2800) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('Could not save. Storage may be full or blocked.'); return false; } }
};

/* ---------- spots ---------- */
const TYPES = {
  structure: { label: 'Structure', color: '#f5a524', glyph: 'S' },
  weeds:     { label: 'Weed edge', color: '#4cc36b', glyph: 'W' },
  dropoff:   { label: 'Drop-off',  color: '#4da3ff', glyph: 'D' },
  hump:      { label: 'Hump or reef', color: '#c58bff', glyph: 'H' },
  dock:      { label: 'Dock or pier', color: '#ff7a59', glyph: 'Dk' },
  inlet:     { label: 'Inlet or creek', color: '#2fd0c0', glyph: 'I' },
  launch:    { label: 'Boat launch', color: '#e9eef0', glyph: 'L' },
  parking:   { label: 'Parking', color: '#9aa7ff', glyph: 'P' },
  other:     { label: 'Other', color: '#f2e14c', glyph: '•' }
};
const SPECIES = ['Walleye', 'Muskie', 'Northern pike', 'Largemouth bass', 'Smallmouth bass', 'Bluegill', 'Crappie', 'Perch', 'Trout', 'Catfish', 'Sturgeon', 'Other'];
const num = v => (v === '' || v == null || !isFinite(Number(v))) ? null : Number(v);

function cleanSpot(s) {
  if (!s || typeof s !== 'object') return null;
  const lat = num(s.lat), lng = num(s.lng), px = num(s.px), py = num(s.py);
  const hasGeo = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  if (!hasGeo && (px == null || py == null)) return null;
  return {
    id: String(s.id || uid()).slice(0, 40),
    name: String(s.name || 'Spot').slice(0, 80),
    type: TYPES[s.type] ? s.type : 'other',
    lat: hasGeo ? lat : null, lng: hasGeo ? lng : null,
    lakeId: s.lakeId === undefined ? undefined : (s.lakeId ? String(s.lakeId).slice(0, 40) : null),
    sheet: s.sheet ? String(s.sheet).slice(0, 20) : null,
    px, py,
    anchor: s.anchor === 'gps' || s.anchor === 'chart' ? s.anchor : null,
    depth: num(s.depth),
    species: Array.isArray(s.species) ? s.species.map(String).filter(x => SPECIES.includes(x)) : [],
    notes: String(s.notes || '').slice(0, 4000),
    created: Number(s.created) || Date.now(),
    updated: Number(s.updated) || Date.now(),
    catches: Array.isArray(s.catches) ? s.catches.filter(c => c && typeof c === 'object').map(c => ({
      id: String(c.id || uid()).slice(0, 40), ts: Number(c.ts) || Date.now(),
      species: String(c.species || '').slice(0, 40), size: num(c.size), lure: String(c.lure || '').slice(0, 80)
    })) : []
  };
}
let spots = store.get(KEYS.spots, []);
spots = (Array.isArray(spots) ? spots : []).map(cleanSpot).filter(Boolean);
function saveSpots() { store.set(KEYS.spots, spots); }
const saveSoon = debounce(saveSpots, 350);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveSpots(); });
addEventListener('pagehide', saveSpots);
function askPersist() { try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* optional */ } }

/* ---------- geometry ---------- */
function dist(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function fmtDist(m) {
  const ft = m * 3.28084;
  if (ft < 500) return Math.max(10, Math.round(ft / 10) * 10) + ' ft';
  const mi = m / 1609.344;
  return (mi < 10 ? mi.toFixed(1) : Math.round(mi)) + ' mi';
}
function compass(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  const deg = (Math.atan2(y, x) / r + 360) % 360;
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}
const fmtWhen = ts => new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// A chart is placed on the earth by tf = { cx, cy (web-mercator metres of the image centre), s (metres per image pixel), rot (radians) }
const MERC = L.Projection.SphericalMercator;
function pxToWorld(tf, w, h, u, v) {
  const dx = (u - w / 2) * tf.s, dy = -(v - h / 2) * tf.s, c = Math.cos(tf.rot), s = Math.sin(tf.rot);
  return { x: tf.cx + dx * c - dy * s, y: tf.cy + dx * s + dy * c };
}
function worldToPx(tf, w, h, X, Y) {
  const c = Math.cos(tf.rot), s = Math.sin(tf.rot), ox = X - tf.cx, oy = Y - tf.cy;
  return { u: (ox * c + oy * s) / tf.s + w / 2, v: -(-ox * s + oy * c) / tf.s + h / 2 };
}
const toLL = (tf, sh, u, v) => { const p = pxToWorld(tf, sh.w, sh.h, u, v); const ll = MERC.unproject(L.point(p.x, p.y)); return { lat: ll.lat, lng: ll.lng }; };
const toPx = (tf, sh, lat, lng) => { const P = MERC.project(L.latLng(lat, lng)); return worldToPx(tf, sh.w, sh.h, P.x, P.y); };

/* ---------- lakes and calibration ---------- */
let lakes = [];
let cal = store.get(KEYS.cal, {});
if (!cal || typeof cal !== 'object') cal = {};
let custom = store.get(KEYS.custom, []);
custom = (Array.isArray(custom) ? custom : []).filter(c => c && c.id && isFinite(c.center && c.center[0]) && isFinite(c.center[1])).map(c => ({ id: String(c.id).slice(0, 40), name: String(c.name || 'My lake').slice(0, 60), custom: true, center: [Number(c.center[0]), Number(c.center[1])], zoom: Number(c.zoom) || 15, sheets: [] }));
const saveCustom = () => store.set(KEYS.custom, custom);
const lakeById = id => lakes.find(l => l.id === id) || custom.find(l => l.id === id) || null;
const isSat = () => { const l = curLake(); return !!(l && l.custom); };
const calKey = (lake, sh) => lake.id + '/' + sh.id;
const calOf = (lake, sh) => { const c = cal[calKey(lake, sh)]; return c && c.tf && Array.isArray(c.pts) && c.pts.length ? c : null; };
function defaultTf(lake, sh) {
  const p = MERC.project(L.latLng(lake.center[0], lake.center[1]));
  return { cx: p.x, cy: p.y, s: sh.mpp / Math.cos(lake.center[0] * Math.PI / 180), rot: 0 };
}
function solveTf(lake, sh, pts) {
  let best = null, bd = 0;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const d = Math.hypot(pts[i].X - pts[j].X, pts[i].Y - pts[j].Y);
    if (d > bd) { bd = d; best = [pts[i], pts[j]]; }
  }
  let tf;
  if (best && bd >= 80) {
    const [a, b] = best, du = b.u - a.u, dv = b.v - a.v;
    tf = { cx: 0, cy: 0, s: bd / Math.hypot(du, dv), rot: Math.atan2(b.Y - a.Y, b.X - a.X) - Math.atan2(-dv, du) };
    const p = pxToWorld(tf, sh.w, sh.h, a.u, a.v); tf.cx = a.X - p.x; tf.cy = a.Y - p.y;
  } else {
    const a = pts[pts.length - 1];
    tf = { ...defaultTf(lake, sh), cx: 0, cy: 0 };
    const p = pxToWorld(tf, sh.w, sh.h, a.u, a.v); tf.cx = a.X - p.x; tf.cy = a.Y - p.y;
  }
  return tf;
}

// Spots placed by eye belong to the chart, so their coordinates follow the GPS setup.
// Spots dropped from a GPS fix, and older spots that already have coordinates, keep them.
function tieSpotsToGps(lake, sh) {
  const c = calOf(lake, sh); if (!c) return 0;
  let n = 0;
  for (const s of spots) {
    if (s.lakeId !== lake.id || s.sheet !== sh.id || s.px == null || s.py == null) continue;
    if (s.lat != null && s.anchor !== 'chart') continue;
    const ll = toLL(c.tf, sh, s.px, s.py);
    if (s.anchor === 'chart' && s.lat === ll.lat && s.lng === ll.lng) continue;
    s.lat = ll.lat; s.lng = ll.lng; s.anchor = 'chart'; n++;
  }
  if (n) saveSpots();
  return n;
}
const tieAllSpots = () => { for (const l of lakes) for (const sh of l.sheets) tieSpotsToGps(l, sh); };

/* depth grid: only lakes whose contours were traced and checked */
const gridCache = new Map();
function depthAtPx(lake, sh, u, v) {
  if (!lake.depth || !sh.grid) return null;
  const k = lake.id + '/' + sh.id;
  if (!gridCache.has(k)) {
    const g = sh.grid, a = new Uint8Array(g.w * g.h); let i = 0;
    for (let n = 0; n < g.rle.length; n += 2) { a.fill(g.rle[n], i, i + g.rle[n + 1]); i += g.rle[n + 1]; }
    gridCache.set(k, a);
  }
  const g = sh.grid, a = gridCache.get(k);
  const gx = Math.floor(u / g.cell), gy = Math.floor(v / g.cell);
  if (gx < 0 || gy < 0 || gx >= g.w || gy >= g.h) return null;
  const b = a[gy * g.w + gx];
  if (b === 99) return null;
  const lv = lake.depth.levels;
  if (b < lake.depth.floor) return { text: `under ${lv[lake.depth.floor - 1]} ft` };
  const lo = lv[b - 1], hi = b < lv.length ? lv[b] : null;
  return { text: hi ? `${lo}\u2013${hi} ft` : `${lo}+ ft` };
}

/* ---------- home screen ---------- */
function paintHome() {
  const built = lakes.map(l => `<li><button class="homebtn" data-id="${esc(l.id)}">
    <b>${esc(l.name)}</b>
    <small>${esc(l.county)} County${l.acres ? ' · ' + Math.round(l.acres).toLocaleString() + ' acres' : ''} · max ${l.maxDepth} ft</small></button></li>`).join('');
  const mine = custom.map(l => `<li><button class="homebtn" data-id="${esc(l.id)}"><b>${esc(l.name)}</b><small>Satellite map · added by you</small></button></li>`).join('');
  $('#lakeList').innerHTML = built + mine + '<li><button class="homebtn add" id="btnAddLake"><b>+ Add a lake</b><small>Any lake or pond, on a satellite map</small></button></li>';
}
$('#lakeList').addEventListener('click', e => {
  if (e.target.closest('#btnAddLake')) return startAddLake();
  const b = e.target.closest('[data-id]'); if (b) openLake(b.dataset.id);
});

/* ---------- lake screen ---------- */
let map = null, cur = null, sheetNo = 0, imgLayer = null, dotLayer = null, spotLayer = null, carLine = null, popup = null;
let fitZoom = 0;
const curLake = () => cur && lakeById(cur);
const curSheet = () => { const l = curLake(); return l && l.sheets[sheetNo]; };
const curTf = () => { const l = curLake(), sh = curSheet(); const c = l && sh && calOf(l, sh); return c ? c.tf : null; };
const latlng = (u, v) => L.latLng(-v, u);

let mapKind = null, adding = false;
function ensureMap(kind) {
  if (map && mapKind === kind) return;
  if (map) { map.remove(); map = null; imgLayer = null; dotLayer = null; carLine = null; popup = null; markers.clear(); }
  mapKind = kind;
  if (kind === 'sat') {
    map = L.map('map', { zoomControl: false, maxZoom: 20 });
    map.attributionControl.setPrefix(false);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, maxZoom: 20, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' }).addTo(map);
  } else {
    map = L.map('map', { crs: L.CRS.Simple, zoomControl: false, attributionControl: false, zoomSnap: 0, zoomDelta: 0.5, wheelPxPerZoomLevel: 90, inertia: true, bounceAtZoomLimits: false });
  }
  spotLayer = L.layerGroup().addTo(map);
  map.on('zoomend', () => { for (const s of spots) refreshMarker(s); });
  map.on('click', onMapClick);
  map.on('contextmenu', e => { if (pick || adding) return; if (kind === 'sat') addSpotAtLL(e.latlng); else addSpotAtPx(e.latlng.lng, -e.latlng.lat); });
}
function openLake(id) {
  const lake = lakeById(id); if (!lake) return;
  cur = id; sheetNo = 0; $('#hint').hidden = true;
  adding = false; $('#lakeview').classList.remove('adding'); $('#addbar').hidden = true; $('#tabbar').hidden = false;
  $('#home').hidden = true; $('#lakeview').hidden = false;
  ensureMap(lake.custom ? 'sat' : 'chart'); map.invalidateSize();
  $('#lakeTitle').textContent = lake.name;
  $('#btnGps').textContent = lake.custom ? 'Lake' : 'GPS';
  const h = store.get(KEYS.hints, {});
  if (lake.custom) {
    endPick(); closeSheet(); clearCarLine();
    fitZoom = 14; $('#sheetTabs').hidden = true; $('#depthPill').hidden = true;
    map.setView(L.latLng(lake.center[0], lake.center[1]), lake.zoom, { animate: false });
    paintMarkers(); drawDot();
    if (!h.satNote) showHint('This is a satellite lake. Open it while you have signal and look around, and the map you view is saved for offline use.', () => { h.satNote = true; store.set(KEYS.hints, h); });
    return;
  }
  loadSheet();
  if (!h['cal:' + id] && !calOf(lake, curSheet())) {
    showHint(`${lake.depth ? 'Tap anywhere on the chart for its depth.' : 'Read depths from the contour lines on this chart.'} To see yourself, your spots and your car on this chart, set up GPS once while you are at ${lake.name} (GPS tab).`, () => { h['cal:' + id] = true; store.set(KEYS.hints, h); });
  }
}
function loadSheet() {
  const lake = curLake(), sh = curSheet(); if (!lake || !sh) return;
  endPick(); closeSheet(); clearCarLine();
  if (imgLayer) map.removeLayer(imgLayer);
  if (dotLayer) { map.removeLayer(dotLayer.dot); map.removeLayer(dotLayer.ring); dotLayer = null; }
  const b = L.latLngBounds(latlng(0, sh.h), latlng(sh.w, 0));
  imgLayer = L.imageOverlay(sh.img, b, { interactive: false }).addTo(map);
  map.setMaxBounds(b.pad(0.6));
  { const z = map.getSize(); fitZoom = Math.log2(Math.min((z.x - 16) / sh.w, (z.y - 16) / sh.h)); }
  map.setMinZoom(-20); map.setMaxZoom(20);
  map.setView(b.getCenter(), fitZoom, { animate: false });
  map.setMinZoom(fitZoom - 0.8); map.setMaxZoom(fitZoom + 3.5);
  const tabs = $('#sheetTabs');
  if (lake.sheets.length > 1) {
    tabs.hidden = false;
    tabs.innerHTML = lake.sheets.map((x, i) => `<button class="chip" data-sheet="${i}" aria-pressed="${i === sheetNo}">Sheet ${i + 1}</button>`).join('');
  } else tabs.hidden = true;
  paintMarkers(); drawDot(); updateDepthPill();
}
$('#sheetTabs').addEventListener('click', e => {
  const b = e.target.closest('[data-sheet]'); if (!b) return;
  sheetNo = Number(b.dataset.sheet); loadSheet();
});
$('#backBtn').addEventListener('click', () => {
  endPick(); closeSheet(); clearCarLine(); $('#hint').hidden = true;
  adding = false; $('#lakeview').classList.remove('adding'); $('#addbar').hidden = true;
  $('#lakeview').hidden = true; $('#home').hidden = false; cur = null; paintHome();
});

function onMapClick(e) {
  if (pick) return;
  if (!$('#sheet').hidden) { closeSheet(); return; }
  const lake = curLake(), sh = curSheet(); if (!lake || !lake.depth) return;
  const d = depthAtPx(lake, sh, e.latlng.lng, -e.latlng.lat);
  const html = d ? `Chart depth: about ${esc(d.text)}<small>Estimate from the old survey. Trust your sonar.</small>` : 'No chart depth here<small>Outside the charted lake.</small>';
  if (popup) map.closePopup(popup);
  popup = L.popup({ closeButton: false, autoPan: false, offset: [0, -2] }).setLatLng(e.latlng).setContent(html).openOn(map);
}

/* ---------- pins ---------- */
const markers = new Map();
function spotPx(s) {
  const lake = curLake(), sh = curSheet(); if (!lake || s.lakeId !== lake.id) return null;
  const tf = curTf();
  if (s.sheet && s.sheet !== sh.id) return null;
  if (s.lat != null && tf) {
    const p = toPx(tf, sh, s.lat, s.lng);
    if (!s.sheet && (p.u < -0.25 * sh.w || p.u > 1.25 * sh.w || p.v < -0.25 * sh.h || p.v > 1.25 * sh.h)) return null;
    return p;
  }
  if (s.px != null && s.sheet === sh.id) return { u: s.px, v: s.py };
  return null;
}
function spotLL(s) {
  if (isSat()) return s.lakeId === cur && s.lat != null ? L.latLng(s.lat, s.lng) : null;
  const p = spotPx(s); return p ? latlng(p.u, p.v) : null;
}
function iconFor(s) {
  const t = TYPES[s.type] || TYPES.other;
  const label = map && map.getZoom() >= fitZoom + 1 ? `<span class="pin-label">${esc(s.name)}${s.depth != null ? ' · ' + esc(s.depth) + ' ft' : ''}</span>` : '';
  return L.divIcon({ className: 'pin-wrap', iconSize: [34, 44], iconAnchor: [17, 42], html: `<div class="pin" style="--c:${t.color}"><span>${esc(t.glyph)}</span></div>${label}` });
}
function paintMarkers() {
  if (!map) return;
  spotLayer.clearLayers(); markers.clear();
  let n = 0;
  for (const s of spots) {
    const ll = spotLL(s); if (!ll) continue;
    n++;
    const m = L.marker(ll, { icon: iconFor(s), keyboard: false, title: s.name });
    m.on('click', e => { L.DomEvent.stopPropagation(e); openSpot(s.id); });
    m.addTo(spotLayer); markers.set(s.id, m);
  }
  $('#count').textContent = n ? String(n) : '';
}
function refreshMarker(s) {
  const m = markers.get(s.id); if (!m) return;
  const ll = spotLL(s); if (ll) m.setLatLng(ll);
  m.setIcon(iconFor(s)); m.options.title = s.name;
}
const lakeSpots = () => { const l = curLake(); return l ? spots.filter(s => s.lakeId === l.id) : []; };

/* ---------- GPS ---------- */
let fix = null, watchId = null, wantCenter = false;
function geoMsg(e) {
  if (e && e.code === 1) return 'Location is blocked. In iPhone Settings, turn on Location Services and allow it for Safari Websites.';
  if (e && e.code === 3) return 'Still looking for a GPS fix. Try again with a clear view of the sky.';
  return (e && e.message) || 'Could not get your location.';
}
function onPos(p) {
  fix = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() };
  $('#btnLocate').classList.add('on');
  drawDot(); updateDepthPill();
  if (carLine) drawCarLine();
  if (wantCenter) { wantCenter = false; centerOnFix(); }
}
function onPosErr(e) {
  wantCenter = false; toast(geoMsg(e), 4500);
  if (e && e.code === 1 && watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
}
function startWatch() {
  if (!('geolocation' in navigator)) { toast('This browser has no location access.'); return false; }
  if (watchId == null) watchId = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 4000, timeout: 30000 });
  return true;
}
function getFix() {
  return new Promise((res, rej) => {
    if (fix && watchId != null && Date.now() - fix.t < 8000) return res(fix);
    if (!('geolocation' in navigator)) return rej(new Error('This browser has no location access.'));
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }), rej,
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
function myLL() {
  if (!fix) return null;
  if (isSat()) return L.latLng(fix.lat, fix.lng);
  const p = myPx(); return p ? latlng(p.u, p.v) : null;
}
function myPx() {
  const sh = curSheet(), tf = curTf();
  if (!fix || !sh || !tf) return null;
  return toPx(tf, sh, fix.lat, fix.lng);
}
function drawDot() {
  if (!map) return;
  if (isSat()) {
    if (!fix) return;
    const ll = L.latLng(fix.lat, fix.lng);
    if (!dotLayer) dotLayer = {
      ring: L.circle(ll, { radius: fix.acc, color: '#4da3ff', weight: 1, fillColor: '#4da3ff', fillOpacity: 0.12, interactive: false }).addTo(map),
      dot: L.circleMarker(ll, { radius: 8, color: '#ffffff', weight: 3, fillColor: '#2f7cff', fillOpacity: 1, interactive: false }).addTo(map)
    }; else { dotLayer.ring.setLatLng(ll).setRadius(fix.acc); dotLayer.dot.setLatLng(ll); }
    return;
  }
  const p = myPx(), sh = curSheet();
  if (!p || p.u < -0.3 * sh.w || p.u > 1.3 * sh.w || p.v < -0.3 * sh.h || p.v > 1.3 * sh.h) {
    if (dotLayer) { map.removeLayer(dotLayer.dot); map.removeLayer(dotLayer.ring); dotLayer = null; }
    return;
  }
  const ll = latlng(p.u, p.v), tf = curTf();
  const rpx = (fix.acc / Math.cos(fix.lat * Math.PI / 180)) / tf.s;
  if (!dotLayer) {
    dotLayer = {
      ring: L.circle(ll, { radius: rpx, color: '#4da3ff', weight: 1, fillColor: '#4da3ff', fillOpacity: 0.12, interactive: false }).addTo(map),
      dot: L.circleMarker(ll, { radius: 8, color: '#ffffff', weight: 3, fillColor: '#2f7cff', fillOpacity: 1, interactive: false }).addTo(map)
    };
  } else { dotLayer.ring.setLatLng(ll).setRadius(rpx); dotLayer.dot.setLatLng(ll); }
}
function updateDepthPill() {
  const pill = $('#depthPill'), lake = curLake(), sh = curSheet();
  const p = lake && lake.depth ? myPx() : null;
  const d = p ? depthAtPx(lake, sh, p.u, p.v) : null;
  if (!d) { pill.hidden = true; return; }
  pill.textContent = `Chart depth here: about ${d.text}`; pill.hidden = false;
}
function centerOnFix() {
  if (isSat()) { if (fix) map.setView([fix.lat, fix.lng], Math.max(map.getZoom(), 17)); return; }
  const p = myPx(), sh = curSheet();
  if (!p || p.u < 0 || p.u > sh.w || p.v < 0 || p.v > sh.h) { toast('You are not on this chart.'); return; }
  map.setView(latlng(p.u, p.v), Math.max(map.getZoom(), fitZoom + 1.5));
}
$('#btnLocate').addEventListener('click', async () => {
  if (adding) {
    if (!startWatch()) return;
    try { const f = await getFix(); fix = f; map.setView([f.lat, f.lng], 16); } catch (e) { toast(geoMsg(e), 4500); }
    return;
  }
  if (!isSat() && !curTf()) { toast('Set up GPS for this chart first. Tap the GPS tab.', 4000); return; }
  if (!startWatch()) return;
  if (fix) centerOnFix(); else { wantCenter = true; toast('Finding you…'); }
});

/* car */
function parkingSpots() { return lakeSpots().filter(s => s.type === 'parking' && s.lat != null); }
function nearestParking() {
  const list = parkingSpots(); if (!list.length || !fix) return null;
  return list.map(s => ({ s, d: dist(fix, s) })).sort((a, b) => a.d - b.d)[0];
}
function drawCarLine() {
  const n = nearestParking(), a = myLL(); if (!n || !a) { clearCarLine(); return; }
  const p = spotLL(n.s); if (!p) { clearCarLine(); return; }
  const pts = [a, p];
  if (!carLine) carLine = L.polyline(pts, { color: '#9aa7ff', weight: 3, dashArray: '6 8', interactive: false }).addTo(map); else carLine.setLatLngs(pts);
}
function clearCarLine() { if (carLine && map) map.removeLayer(carLine); carLine = null; }
$('#btnCar').addEventListener('click', async () => {
  if (adding) return;
  if (!parkingSpots().length) { toast('No parking pin yet. Tap + Add spot, then Mark my car here.', 4200); return; }
  if (!startWatch()) return;
  if (!fix) { try { fix = await getFix(); } catch (e) { toast(geoMsg(e), 4500); return; } }
  const n = nearestParking(); if (!n) return;
  drawCarLine();
  toast(`${n.s.name}: ${fmtDist(n.d)} ${compass(fix, n.s)} of you`, 5000);
});

/* ---------- GPS setup (calibration) ---------- */
$('#btnGps').addEventListener('click', openGps);
function openGps() {
  if (isSat()) return openLakeMenu();
  const lake = curLake(), sh = curSheet();
  const c = calOf(lake, sh), n = c ? c.pts.length : 0;
  const status = !c ? '<span class="badge warn">Not set up</span>'
    : n >= 2 ? `<span class="badge ok">Set up, ${n} points</span>` : '<span class="badge warn">Set up with 1 point</span>';
  sheetBody.innerHTML = `
    <p>${status}</p>
    <p class="tip">${n >= 2 ? 'Your GPS dot, spots and car line show on this chart. Add more points any time to tighten it up.' : n === 1 ? 'The chart is placed, but one point can only slide it. Add a second point about a football field or more away from the first to fix the scale and the turn.' : 'This tells the app where the chart sits on earth. You do it once, while you are at the lake.'}</p>
    <ol class="steps">
      <li>Stand on a spot you can find on the chart: a boat launch, a dock, a point of land.</li>
      <li>Tap <b>Add a point here</b>. The app grabs your GPS position.</li>
      <li>Slide the chart until the crosshair is on that exact spot, then tap <b>Set</b>.</li>
      <li>Repeat at a second spot far from the first.</li>
    </ol>
    <div class="btnrow"><button class="btn primary" data-act="cal-add">Add a point here</button>
    ${c ? '<button class="btn danger" data-act="cal-reset">Reset</button>' : ''}</div>
    ${lake.sheets.length > 1 ? '<p class="note">This is sheet ' + (sheetNo + 1) + '. Each sheet is set up on its own.</p>' : ''}`;
  showSheet('GPS setup', 'gps');
}
function openLakeMenu() {
  const lake = curLake();
  sheetBody.innerHTML = `
    <div class="field"><label for="f-lname">Lake name</label><input id="f-lname" type="text" maxlength="60" value="${esc(lake.name)}" autocomplete="off"></div>
    <p class="tip">This lake uses a satellite map, so your GPS dot, spots and parking work with no setup.</p>
    <div class="btnrow"><button class="btn sm" data-act="lake-here">Make this view the lake's start view</button></div>
    <div class="btnrow"><button class="btn sm danger" data-act="lake-del">Delete this lake</button></div>
    <p class="note">Deleting a lake also deletes the spots you saved on it.</p>`;
  showSheet('Lake', 'lakemenu');
}
async function calAdd() {
  if (!startWatch()) return;
  toast('Getting a GPS fix…');
  let f; try { f = await getFix(); } catch (e) { toast(geoMsg(e), 4500); return; }
  fix = f; drawDot();
  startPick('cal', null, f);
}

/* ---------- pick mode (crosshair) ---------- */
let pick = null;
function startPick(mode, id, f) {
  pick = { mode, id, fix: f };
  closeSheet();
  $('#cross').hidden = false; $('#tabbar').hidden = true; $('#pickbar').hidden = false; $('#hint').hidden = true;
  $('#pickText').textContent = mode === 'cal'
    ? `Slide the chart until the crosshair is on the exact spot where you are standing.${f.acc > 25 ? ` GPS is only good to about ${Math.round(f.acc * 3.28)} ft right now, so wait a moment if you can.` : ''}`
    : mode === 'move' ? 'Slide the map so the crosshair is on the new position.' : 'Slide the map so the crosshair is on the spot.';
  $('#pickOk').textContent = mode === 'cal' ? 'Set' : mode === 'move' ? 'Move pin here' : 'Place spot';
  if (mode === 'move') { const s = spots.find(x => x.id === id), ll = s && spotLL(s); if (ll) map.setView(ll, Math.max(map.getZoom(), fitZoom + 1.5), { animate: false }); }
}
function endPick() { pick = null; $('#cross').hidden = true; $('#pickbar').hidden = true; $('#tabbar').hidden = false; }
$('#pickCancel').addEventListener('click', () => { const id = pick && pick.mode === 'move' ? pick.id : null; endPick(); if (id) openSpot(id); });
$('#pickOk').addEventListener('click', () => {
  const c = map.getCenter(), u = c.lng, v = -c.lat, p = pick;
  endPick(); if (!p) return;
  if (isSat()) {
    if (p.mode === 'move') { const s = spots.find(x => x.id === p.id); if (!s) return; s.lat = c.lat; s.lng = c.lng; s.updated = Date.now(); saveSpots(); paintMarkers(); openSpot(s.id); }
    else addSpotAtLL(c);
    return;
  }
  const lake = curLake(), sh = curSheet();
  if (p.mode === 'cal') {
    const k = calKey(lake, sh), old = cal[k], P = MERC.project(L.latLng(p.fix.lat, p.fix.lng));
    const pts = (old ? old.pts : []).concat([{ u, v, X: P.x, Y: P.y }]).slice(-6);
    cal[k] = { pts, tf: solveTf(lake, sh, pts) };
    store.set(KEYS.cal, cal); tieSpotsToGps(lake, sh);
    paintMarkers(); drawDot(); updateDepthPill();
    toast(pts.length >= 2 ? 'Point saved. GPS is set up on this chart.' : 'Point saved. Add a second point farther away to fix the scale.', 4200);
  } else if (p.mode === 'move') {
    const s = spots.find(x => x.id === p.id); if (!s) return;
    placeSpot(s, u, v); s.updated = Date.now(); saveSpots(); paintMarkers(); openSpot(s.id);
  } else addSpotAtPx(u, v);
});
function placeSpot(s, u, v) {
  const sh = curSheet(), tf = curTf();
  s.sheet = sh.id; s.px = u; s.py = v; s.anchor = 'chart';
  if (tf) { const ll = toLL(tf, sh, u, v); s.lat = ll.lat; s.lng = ll.lng; } else { s.lat = null; s.lng = null; }
}

/* ---------- sheet ---------- */
const sheet = $('#sheet'), sheetBody = $('#sheetBody'), sheetTitle = $('#sheetTitle');
function showSheet(title, kind) { sheetTitle.textContent = title; sheet.dataset.kind = kind; sheet.hidden = false; sheetBody.scrollTop = 0; }
function closeSheet() { sheet.hidden = true; sheet.dataset.kind = ''; sheet.dataset.id = ''; }
$('#sheetClose').addEventListener('click', closeSheet);
document.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', openList));
$('#btnAdd').addEventListener('click', openAdd);

function showHint(text, onOk) {
  $('#hintText').textContent = text; $('#hintGo').hidden = true; $('#hint').hidden = false;
  $('#hintOk').onclick = () => { $('#hint').hidden = true; onOk && onOk(); };
}

/* ---------- add spot ---------- */
function openAdd() {
  const calibrated = isSat() || !!curTf();
  sheetBody.innerHTML = `
    <button class="btn big" data-act="add-gps"><b>Mark where I am</b><small>${calibrated ? 'Uses GPS. Best when you are on the water.' : 'Needs GPS set up for this chart first (GPS tab).'}</small></button>
    <button class="btn big" data-act="add-car"><b>Mark my car here</b><small>${calibrated ? 'Drops a parking pin at your location.' : 'Needs GPS set up for this chart first (GPS tab).'}</small></button>
    <button class="btn big" data-act="add-pick"><b>${isSat() ? 'Place on the map' : 'Place on the chart'}</b><small>Slide the ${isSat() ? 'map' : 'chart'} under the crosshair, then place the pin.</small></button>
    <p class="tip">You can also press and hold anywhere on the chart to drop a pin.</p>`;
  showSheet('Add a spot', 'add');
}
function addSpotAtLL(ll, extra = {}) {
  const lake = curLake();
  const s = cleanSpot({ id: uid(), name: 'Spot ' + (lakeSpots().length + 1), type: 'structure', lat: ll.lat, lng: ll.lng, lakeId: lake.id, ...extra });
  spots.push(s); saveSpots(); askPersist(); paintMarkers();
  openSpot(s.id, { focusName: true });
  return s;
}
function addSpotAtPx(u, v, extra = {}) {
  const lake = curLake(), sh = curSheet();
  const s = cleanSpot({ id: uid(), name: 'Spot ' + (lakeSpots().length + 1), type: 'structure', px: u, py: v, lat: null, lng: null, lakeId: lake.id, sheet: sh.id, ...extra });
  placeSpot(s, u, v);
  if (extra.anchor) s.anchor = extra.anchor;
  spots.push(s); saveSpots(); askPersist(); paintMarkers();
  openSpot(s.id, { focusName: true });
  return s;
}
async function addHere(type) {
  if (isSat()) {
    toast('Getting a GPS fix…');
    try {
      const f = await getFix(); startWatch(); fix = f;
      addSpotAtLL(L.latLng(f.lat, f.lng), type === 'parking' ? { type: 'parking', name: 'Car' } : {});
      drawDot();
      toast(f.acc > 30 ? `Pin dropped. GPS is accurate to about ${Math.round(f.acc * 3.28)} ft.` : 'Pin dropped at your location.');
    } catch (e) { toast(geoMsg(e), 4500); }
    return;
  }
  const tf = curTf();
  if (!tf) { toast('Set up GPS for this chart first. Tap the GPS tab.', 4200); return; }
  toast('Getting a GPS fix…');
  try {
    const f = await getFix(); startWatch(); fix = f;
    const sh = curSheet(), p = toPx(tf, sh, f.lat, f.lng);
    const extra = { anchor: 'gps', ...(type === 'parking' ? { type: 'parking', name: 'Car' } : {}) };
    addSpotAtPx(p.u, p.v, extra);
    drawDot();
    toast(f.acc > 30 ? `Pin dropped. GPS is accurate to about ${Math.round(f.acc * 3.28)} ft.` : 'Pin dropped at your location.');
  } catch (e) { toast(geoMsg(e), 4500); }
}

/* ---------- spot list ---------- */
function openList() {
  sheetBody.innerHTML = `<div class="searchrow"><input id="q" type="search" placeholder="Search name, fish or notes" autocomplete="off" aria-label="Search spots"></div><ul class="rows" id="rows"></ul>`;
  showSheet(curLake().name + ' spots', 'list'); paintRows();
}
function paintRows() {
  const ul = $('#rows'); if (!ul) return;
  const q = ($('#q') ? $('#q').value : '').trim().toLowerCase();
  let list = lakeSpots().filter(s => !q || [s.name, s.notes, s.species.join(' '), TYPES[s.type].label].join(' ').toLowerCase().includes(q));
  list = fix ? list.map(s => ({ s, d: s.lat != null ? dist(fix, s) : null })).sort((a, b) => (a.d ?? 1e12) - (b.d ?? 1e12)) : list.slice().sort((a, b) => b.updated - a.updated).map(s => ({ s, d: null }));
  if (!list.length) { ul.innerHTML = lakeSpots().length ? '<li class="empty">Nothing matches that search.</li>' : '<li class="empty">No spots on this lake yet. Tap + Add spot.</li>'; return; }
  ul.innerHTML = list.map(({ s, d }) => {
    const t = TYPES[s.type];
    const bits = [t.label, s.depth != null ? s.depth + ' ft' : '', s.species.slice(0, 2).join(', '), s.catches.length ? s.catches.length + ' caught' : ''].filter(Boolean).join(' · ');
    return `<li><button class="row" data-act="open-spot" data-id="${esc(s.id)}"><span class="dot" style="--c:${t.color}"></span><span class="txt"><b>${esc(s.name)}</b><small>${esc(bits)}</small></span>${d != null ? `<span class="dist">${fmtDist(d)}</span>` : ''}</button></li>`;
  }).join('');
}

/* ---------- spot sheet ---------- */
function chartLine(s) {
  const lake = curLake(), sh = curSheet(); if (!lake || !lake.depth) return '';
  const p = spotPx(s); if (!p) return '';
  const d = depthAtPx(lake, sh, p.u, p.v);
  return d ? `<p class="tip">The old chart says about ${esc(d.text)} here. Your sonar reading below is the one to trust.</p>` : '';
}
function openSpot(id, opts = {}) {
  const s = spots.find(x => x.id === id); if (!s) return;
  const typeChips = Object.entries(TYPES).map(([k, t]) => `<button type="button" class="chip" role="radio" aria-checked="${s.type === k}" data-type="${k}"><i style="--c:${t.color}"></i>${esc(t.label)}</button>`).join('');
  const spChips = SPECIES.map(sp => `<button type="button" class="chip" aria-pressed="${s.species.includes(sp)}" data-sp="${esc(sp)}">${esc(sp)}</button>`).join('');
  const spOpts = SPECIES.map(sp => `<option>${esc(sp)}</option>`).join('');
  const where = s.lat != null ? `${s.lat.toFixed(5)}, ${s.lng.toFixed(5)}` : 'Not tied to GPS yet';
  sheetBody.innerHTML = `
    <div class="field"><label for="f-name">Name</label><input id="f-name" type="text" maxlength="80" value="${esc(s.name)}" autocomplete="off"></div>
    <div class="field"><span class="lbl">Type</span><div class="chips" role="radiogroup" aria-label="Spot type" id="f-type">${typeChips}</div></div>
    <div class="field two">
      <div><label for="f-depth">Depth (ft)</label><input id="f-depth" type="number" inputmode="decimal" min="0" step="0.5" value="${s.depth ?? ''}"></div>
      <div><span class="lbl">Position</span><div class="coords">${where}</div></div>
    </div>
    ${chartLine(s)}
    <div class="field"><span class="lbl">Fish here</span><div class="chips" id="f-species">${spChips}</div></div>
    <div class="field"><label for="f-notes">Notes</label><textarea id="f-notes" rows="3" placeholder="Bottom, cover, wind, what worked">${esc(s.notes)}</textarea></div>
    <div class="btnrow"><button class="btn sm" data-act="move">Move pin</button><button class="btn sm" data-act="copy">Copy coordinates</button><button class="btn sm danger" data-act="delete">Delete</button></div>
    <h3>Catch log</h3>
    <div class="catchform">
      <select id="c-sp" aria-label="Species">${spOpts}</select>
      <input id="c-size" type="number" inputmode="decimal" min="0" step="0.25" placeholder="Length (in)" aria-label="Length in inches">
      <input id="c-lure" type="text" maxlength="80" class="full" placeholder="Lure or bait" aria-label="Lure or bait" autocomplete="off">
      <div class="full"><label class="lbl" for="c-when">When (leave blank for right now)</label><input id="c-when" type="datetime-local"></div>
      <button class="btn primary full" data-act="add-catch">Log catch</button>
    </div>
    <ul class="catches" id="catches">${catchesHTML(s)}</ul>`;
  showSheet(s.name, 'spot'); sheet.dataset.id = s.id;
  if (s.species[0]) $('#c-sp').value = s.species[0];
  const sll = spotLL(s);
  if (sll) { const size = map.getSize(), c = map.latLngToContainerPoint(sll); map.panBy([c.x - size.x / 2, c.y - size.y * 0.16], { animate: false }); }
  if (opts.focusName) { const f = $('#f-name'); f.focus(); f.select(); }
}
function catchesHTML(s) {
  if (!s.catches.length) return '<li class="empty">Nothing logged yet.</li>';
  return s.catches.slice().sort((a, b) => b.ts - a.ts).map(c => {
    const line = [c.species, c.size != null ? c.size + ' in' : '', c.lure].filter(Boolean).join(' · ');
    return `<li class="catch"><div class="txt"><b>${esc(line || 'Catch')}</b><small>${esc(fmtWhen(c.ts))}</small></div><button class="x" data-act="del-catch" data-cid="${esc(c.id)}" aria-label="Remove this catch">×</button></li>`;
  }).join('');
}
const curSpot = () => spots.find(x => x.id === sheet.dataset.id);
let armTimer;
function arm(btn, label, action) {
  if (btn.classList.contains('armed')) { clearTimeout(armTimer); action(); return; }
  const orig = btn.textContent; btn.classList.add('armed'); btn.textContent = label;
  armTimer = setTimeout(() => { btn.classList.remove('armed'); btn.textContent = orig; }, 3500);
}

/* ---------- add a lake (satellite) ---------- */
async function startAddLake() {
  cur = null; adding = true; sheetNo = 0;
  $('#home').hidden = true; $('#lakeview').hidden = false; $('#lakeview').classList.add('adding');
  ensureMap('sat'); map.invalidateSize(); fitZoom = 14;
  spotLayer.clearLayers(); if (dotLayer) { map.removeLayer(dotLayer.dot); map.removeLayer(dotLayer.ring); dotLayer = null; }
  $('#lakeTitle').textContent = 'Add a lake'; $('#sheetTabs').hidden = true; $('#depthPill').hidden = true; $('#hint').hidden = true;
  $('#tabbar').hidden = true; $('#addbar').hidden = false; $('#addName').value = '';
  map.setView(fix ? [fix.lat, fix.lng] : [43.1, -88.4], fix ? 16 : 10, { animate: false });
  if (!fix) {
    toast('Finding you… or drag the map to your lake.', 3500);
    try { if (startWatch()) { const f = await getFix(); fix = f; if (adding) map.setView([f.lat, f.lng], 16, { animate: false }); } } catch (e) { /* user can drag the map */ }
  }
}
$('#addSave').addEventListener('click', () => {
  const name = $('#addName').value.trim();
  if (!name) { toast('Type a name for the lake first.'); $('#addName').focus(); return; }
  const c = map.getCenter();
  const l = { id: 'c-' + uid(), name: name.slice(0, 60), custom: true, center: [c.lat, c.lng], zoom: Math.max(13, Math.round(map.getZoom())), sheets: [] };
  custom.push(l); saveCustom(); adding = false;
  openLake(l.id); toast(name + ' added.');
});

/* ---------- backup ---------- */
function backupHTML() {
  const last = store.get(KEYS.backup, null);
  return `<p class="tip">Your spots and GPS setup live on this phone only. Export a copy now and then and keep it in Files or iCloud Drive. ${last ? 'Last export: ' + esc(fmtWhen(last)) + '.' : 'You have not exported yet.'}</p>
    <div class="btnrow"><button class="btn sm" data-act="export-json">Export everything</button><button class="btn sm" data-act="export-gpx">Export GPX</button><label class="btn sm" for="importFile">Import</label></div>
    <input id="importFile" class="sr" type="file" accept=".json,application/json">`;
}
$('#btnBackup').addEventListener('click', () => { sheetBody.innerHTML = backupHTML(); showSheet('Backup', 'backup'); });
const stamp = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
async function deliver(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Lakebook' }); store.set(KEYS.backup, Date.now()); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  store.set(KEYS.backup, Date.now());
}
function exportJSON() {
  if (!spots.length && !Object.keys(cal).length && !custom.length) return toast('Nothing to export yet.');
  deliver(new File([JSON.stringify({ app: 'lakebook', version: 3, exported: new Date().toISOString(), spots, cal, custom }, null, 2)], `lakebook-${stamp()}.json`, { type: 'application/json' }));
}
function exportGPX() {
  const list = spots.filter(s => s.lat != null);
  if (!list.length) return toast('No spots with GPS positions to export yet.');
  const wpts = list.map(s => {
    const lk = lakeById(s.lakeId);
    const desc = [lk ? lk.name : '', TYPES[s.type].label, s.depth != null ? s.depth + ' ft' : '', s.species.join(', '), s.notes].filter(Boolean).join(' | ');
    return `  <wpt lat="${s.lat.toFixed(7)}" lon="${s.lng.toFixed(7)}"><name>${esc(s.name)}</name><desc>${esc(desc)}</desc></wpt>`;
  }).join('\n');
  deliver(new File([`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Lakebook" xmlns="http://www.topografix.com/GPX/1/1">\n${wpts}\n</gpx>\n`], `lakebook-${stamp()}.gpx`, { type: 'application/gpx+xml' }));
}
function nearestLakeId(s) {
  if (s.lat == null) return null;
  let best = null, bd = 6000;
  for (const l of lakes) { const d = dist(s, { lat: l.center[0], lng: l.center[1] }); if (d < bd) { bd = d; best = l.id; } }
  return best;
}
async function importFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data && data.spots;
    if (!Array.isArray(list)) throw new Error('No spots found in that file.');
    let added = 0, updated = 0;
    for (const raw of list) {
      const s = cleanSpot(raw); if (!s) continue;
      if (s.lakeId === undefined) s.lakeId = nearestLakeId(s);
      const i = spots.findIndex(x => x.id === s.id);
      if (i < 0) { spots.push(s); added++; } else if (s.updated > spots[i].updated) { spots[i] = s; updated++; }
    }
    let charts = 0;
    if (data && data.cal && typeof data.cal === 'object') {
      for (const [k, v] of Object.entries(data.cal)) {
        if (v && v.tf && isFinite(v.tf.cx) && isFinite(v.tf.cy) && v.tf.s > 0 && Array.isArray(v.pts) && !cal[k]) { cal[k] = v; charts++; }
      }
      store.set(KEYS.cal, cal);
    }
    if (data && Array.isArray(data.custom)) {
      for (const c of data.custom) {
        if (c && c.id && Array.isArray(c.center) && isFinite(c.center[0]) && isFinite(c.center[1]) && !custom.some(x => x.id === c.id)) {
          custom.push({ id: String(c.id).slice(0, 40), name: String(c.name || 'My lake').slice(0, 60), custom: true, center: [Number(c.center[0]), Number(c.center[1])], zoom: Number(c.zoom) || 15, sheets: [] });
        }
      }
      saveCustom(); paintHome();
    }
    saveSpots(); tieAllSpots(); paintMarkers();
    toast(`Imported ${added} new and ${updated} updated spots${charts ? ', ' + charts + ' GPS setups' : ''}.`, 4000);
  } catch (e) { toast(e instanceof SyntaxError ? 'That file is not a Lakebook backup.' : (e.message || 'Could not read that file.'), 4500); }
}

/* ---------- sheet events ---------- */
sheetBody.addEventListener('click', e => {
  const t = e.target.closest('[data-act],[data-type],[data-sp]'); if (!t) return;
  const kind = sheet.dataset.kind, s = kind === 'spot' ? curSpot() : null;
  if (t.dataset.type && s) {
    s.type = t.dataset.type; s.updated = Date.now();
    sheetBody.querySelectorAll('[data-type]').forEach(b => b.setAttribute('aria-checked', String(b === t)));
    refreshMarker(s); saveSoon(); return;
  }
  if (t.dataset.sp && s) {
    const i = s.species.indexOf(t.dataset.sp);
    if (i < 0) s.species.push(t.dataset.sp); else s.species.splice(i, 1);
    s.updated = Date.now(); t.setAttribute('aria-pressed', String(i < 0)); saveSoon(); return;
  }
  switch (t.dataset.act) {
    case 'add-gps': closeSheet(); addHere(); break;
    case 'add-car': closeSheet(); addHere('parking'); break;
    case 'add-pick': startPick('new'); break;
    case 'cal-add': calAdd(); break;
    case 'lake-here': { const l = curLake(), c = map.getCenter(); l.center = [c.lat, c.lng]; l.zoom = Math.round(map.getZoom()); saveCustom(); toast('Start view saved.'); } break;
    case 'lake-del': arm(t, 'Tap again to delete lake', () => {
      const l = curLake(); spots = spots.filter(x => x.lakeId !== l.id); saveSpots();
      custom = custom.filter(x => x.id !== l.id); saveCustom(); closeSheet(); $('#backBtn').click(); toast('Lake deleted.');
    }); break;
    case 'cal-reset': arm(t, 'Tap again to reset', () => {
      delete cal[calKey(curLake(), curSheet())]; store.set(KEYS.cal, cal);
      paintMarkers(); drawDot(); updateDepthPill(); clearCarLine(); openGps(); toast('GPS setup cleared for this chart.');
    }); break;
    case 'open-spot': {
      const sp = spots.find(x => x.id === t.dataset.id), ll = sp && spotLL(sp);
      if (sp) { if (ll) map.setView(ll, Math.max(map.getZoom(), fitZoom + 1.5), { animate: false }); openSpot(sp.id); }
      break;
    }
    case 'move': if (s) startPick('move', s.id); break;
    case 'copy': if (s) {
      if (s.lat == null) { toast('This pin is not tied to GPS yet.'); break; }
      const txt = `${s.lat.toFixed(6)}, ${s.lng.toFixed(6)}`;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => toast('Coordinates copied.'), () => toast(txt, 6000));
    } break;
    case 'delete': if (s) arm(t, 'Tap again to delete', () => { spots = spots.filter(x => x.id !== s.id); saveSpots(); paintMarkers(); closeSheet(); toast('Spot deleted.'); }); break;
    case 'add-catch': if (s) {
      let ts = $('#c-when').value ? new Date($('#c-when').value).getTime() : Date.now();
      if (!isFinite(ts)) ts = Date.now();
      s.catches.push({ id: uid(), ts, species: $('#c-sp').value, size: num($('#c-size').value), lure: $('#c-lure').value.trim().slice(0, 80) });
      s.updated = Date.now(); saveSpots(); $('#catches').innerHTML = catchesHTML(s);
      $('#c-size').value = ''; $('#c-when').value = ''; toast('Catch logged.');
    } break;
    case 'del-catch': if (s) { s.catches = s.catches.filter(c => c.id !== t.dataset.cid); s.updated = Date.now(); saveSpots(); $('#catches').innerHTML = catchesHTML(s); } break;
    case 'export-json': exportJSON(); break;
    case 'export-gpx': exportGPX(); break;
  }
});
sheetBody.addEventListener('input', e => {
  const t = e.target, kind = sheet.dataset.kind;
  if (kind === 'lakemenu' && t.id === 'f-lname') { const l = curLake(); if (l && l.custom) { l.name = t.value.slice(0, 60) || 'My lake'; $('#lakeTitle').textContent = l.name; saveCustom(); } return; }
  if (kind === 'list' && t.id === 'q') return paintRows();
  if (kind === 'spot') {
    const s = curSpot(); if (!s) return;
    if (t.id === 'f-name') { s.name = t.value.slice(0, 80) || 'Spot'; sheetTitle.textContent = s.name; refreshMarker(s); }
    else if (t.id === 'f-depth') { s.depth = num(t.value); refreshMarker(s); }
    else if (t.id === 'f-notes') s.notes = t.value.slice(0, 4000);
    else return;
    s.updated = Date.now(); saveSoon();
  }
});
sheetBody.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'importFile' && t.files && t.files[0]) { importFile(t.files[0]); t.value = ''; }
});

/* ---------- start ---------- */
async function start() {
  try { lakes = await (await fetch('lakes.json')).json(); }
  catch (e) { lakes = []; toast('Could not load the lake charts. Check your connection and reopen the app.', 6000); }
  let changed = false;
  for (const s of spots) if (s.lakeId === undefined) { s.lakeId = nearestLakeId(s); changed = true; }
  if (changed) saveSpots();
  tieAllSpots();
  paintHome();
  try {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    const h = store.get(KEYS.hints, {});
    if (ios && !standalone && !h.install) {
      $('#hintText').textContent = 'Install it first: tap Share in Safari, then Add to Home Screen, and open Lakebook from the new icon. The home-screen app keeps its own data.';
      $('#hintGo').hidden = true; $('#hint').hidden = false;
      $('#hintOk').onclick = () => { $('#hint').hidden = true; h.install = true; store.set(KEYS.hints, h); };
    }
  } catch (e) { /* optional */ }
}
start();
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

})();
