// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Mapa con MapLibre GL, recorrido, posición actual y marcadores de inicio y fin. Solo navegador.
// Fuente de teselas: OpenStreetMap. Antes de publicar a usuarios reales hay que
// cambiar a un proveedor de teselas propio o comercial (ver docs/ARQUITECTURA.md).

import { speedSegments } from './analysis.js';
import { smoothCamera } from './flyover.js';
import { smoothRoute, turnPoint, routeGradient, sliceLine, colorAt } from './routeline.js';

const SAT_TILES = ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'];

const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const EMPTY = { type: 'FeatureCollection', features: [] };
// Relieve: teselas de altura en formato Terrarium (datos abiertos de Mapzen/AWS).
const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];

export function createMap(container, { maplibregl, center = [-70.6483, -33.4489], zoom = 13 }) {
  const map = new maplibregl.Map({
    container,
    style: {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: [OSM_TILES],
          tileSize: 256,
          maxzoom: 19,
          attribution: '© OpenStreetMap',
        },
      },
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0b0f13' } }, { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.75, 'raster-brightness-max': 0.55, 'raster-contrast': 0.18 } }],
    },
    center,
    zoom,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

  map.on('load', () => {
    map.addSource('track', { type: 'geojson', data: EMPTY });
    map.addLayer({
      id: 'track-casing',
      type: 'line',
      source: 'track',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#04121a', 'line-width': 9, 'line-opacity': 0.55 },
    });
    map.addSource('track-speed', { type: 'geojson', data: EMPTY });
    map.addLayer({
      id: 'track-line',
      type: 'line',
      source: 'track-speed',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-width': 5,
        'line-color': ['interpolate', ['linear'], ['get', 'kmh'], 5, '#7fd3ff', 15, '#d4ff3c', 25, '#ffb547', 35, '#ff5a3c'],
      },
    });
    // Vista 3D: una sola línea suavizada y continua, fina, con color de ida y de vuelta
    map.addSource('route', { type: 'geojson', data: EMPTY, lineMetrics: true });
    const round = { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' };
    map.addLayer({ id: 'route-glow', type: 'line', source: 'route', layout: round, paint: { 'line-gradient': routeGradient(), 'line-width': 11, 'line-blur': 7, 'line-opacity': 0.4 } });
    map.addLayer({ id: 'route-halo', type: 'line', source: 'route', layout: round, paint: { 'line-gradient': routeGradient({ solid: 'rgba(3,16,24,0.45)' }), 'line-width': 5.5, 'line-blur': 1 } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: round, paint: { 'line-gradient': routeGradient(), 'line-width': 3 } });
    // punta: une el trazo (que se rehace unas 8 veces por segundo) con el ciclista en cada cuadro
    map.addSource('route-tip', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'tip-glow', type: 'line', source: 'route-tip', layout: round, paint: { 'line-color': '#3ddcff', 'line-width': 11, 'line-blur': 7, 'line-opacity': 0.4 } });
    map.addLayer({ id: 'tip-halo', type: 'line', source: 'route-tip', layout: round, paint: { 'line-color': 'rgba(3,16,24,0.45)', 'line-width': 5.5, 'line-blur': 1 } });
    map.addLayer({ id: 'tip-line', type: 'line', source: 'route-tip', layout: round, paint: { 'line-color': '#3ddcff', 'line-width': 3 } });
    // el ciclista en la vista 3D: un punto con halo suave que viaja sobre la línea
    map.addSource('rider', { type: 'geojson', data: EMPTY });
    const riderLayout = { visibility: 'none' };
    map.addLayer({ id: 'rider-halo', type: 'circle', source: 'rider', layout: riderLayout, paint: { 'circle-radius': 16, 'circle-color': '#d4ff3c', 'circle-opacity': 0.16, 'circle-blur': 0.6, 'circle-pitch-alignment': 'map' } });
    map.addLayer({ id: 'rider-dot', type: 'circle', source: 'rider', layout: riderLayout, paint: { 'circle-radius': 6, 'circle-color': '#d4ff3c', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'map' } });
    // lugar que señala el informe del ride ("Ver en el mapa")
    map.addSource('pin', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'pin-halo', type: 'circle', source: 'pin', paint: { 'circle-radius': 22, 'circle-color': '#ffb547', 'circle-opacity': 0.22, 'circle-blur': 0.4 } });
    map.addLayer({ id: 'pin-dot', type: 'circle', source: 'pin', paint: { 'circle-radius': 7, 'circle-color': '#ffb547', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
    map.addSource('ends', { type: 'geojson', data: EMPTY });
    map.addLayer({
      id: 'ends',
      type: 'circle',
      source: 'ends',
      paint: {
        'circle-radius': 7,
        'circle-color': ['match', ['get', 'k'], 'start', '#d4ff3c', '#ff5a3c'],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    });
    map.addSource('extra', { type: 'geojson', data: EMPTY });
    map.addLayer({
      id: 'extra-line',
      type: 'line',
      source: 'extra',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#ffb547', 'line-width': 4, 'line-dasharray': [1.2, 1.6], 'line-opacity': 0.95 },
    });
    map.addLayer({
      id: 'extra-end',
      type: 'circle',
      source: 'extra',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 8, 'circle-color': '#ffb547', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 },
    });
    map.addSource('here', {
      type: 'geojson',
      data: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: center } },
    });
    map.addLayer({
      id: 'here-halo',
      type: 'circle',
      source: 'here',
      paint: { 'circle-radius': 14, 'circle-color': '#d4ff3c', 'circle-opacity': 0.18 },
    });
    map.addLayer({
      id: 'here-dot',
      type: 'circle',
      source: 'here',
      paint: {
        'circle-radius': 6,
        'circle-color': '#d4ff3c',
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2.5,
      },
    });
    map.fire('ready-layers');
  });

  // Los datos que llegan antes de que el estilo cargue se guardan y se aplican al cargar.
  let ready = false;
  let cam = null; // cámara suavizada de la vista 3D
  let pendingTrack = null;
  let pendingHere = null;
  let pendingEnds = null;
  let pendingExtra = null;
  map.on('ready-layers', () => {
    ready = true;
    if (pendingTrack) applyTrack(pendingTrack);
    if (pendingHere) applyHere(pendingHere);
    if (pendingEnds) applyEnds(pendingEnds);
    if (pendingExtra) applyExtra(pendingExtra);
  });

  // Ejecuta fn cuando las capas propias ya existen (tras 'load'); si ya están, de inmediato.
  function whenLayersReady(fn) {
    if (ready) fn();
    else map.once('ready-layers', fn);
  }

  // Tramos agregados por el rider (inicio y/o final): línea punteada y un punto donde salió o terminó.
  function applyExtra(list) {
    const feats = [];
    for (const { from, to, dot } of list) {
      if (from && to) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[from.lon, from.lat], [to.lon, to.lat]] } });
      if (dot) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [dot.lon, dot.lat] } });
    }
    map.getSource('extra')?.setData({ type: 'FeatureCollection', features: feats });
  }

  function applyTrack(points) {
    map.getSource('track')?.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: points.map((p) => [p.lon, p.lat]) },
    });
    map.getSource('track-speed')?.setData({
      type: 'FeatureCollection',
      features: speedSegments(points).map((s) => ({
        type: 'Feature',
        properties: { kmh: s.kmh },
        geometry: { type: 'LineString', coordinates: [s.a, s.b] },
      })),
    });
    routePoints = points;
    map.getSource('pin')?.setData(EMPTY);
    if (flyOn) applyRoute();
  }

  // Línea suavizada de la vista 3D (solo se calcula al entrar al 3D, no en cada punto GPS)
  let routePoints = [];
  let flyOn = false;
  function applyRoute() {
    const points = routePoints;
    if (points.length < 2) {
      map.getSource('route')?.setData(EMPTY);
      return;
    }
    const line = smoothRoute(points);
    const turn = turnPoint(points);
    routeLine = { line, turn: turn ? line.fracAt(turn.dist) : null, shown: -1, at: 0, tipColor: '' };
    map.getSource('route')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.coords } });
    revealRoute(0);
  }
  // La línea se dibuja solo hasta el ciclista: aparece a medida que avanza.
  let routeLine = null;
  function revealRoute(frac) {
    if (!routeLine) return;
    // Rehacer el degradé cuesta (textura nueva): se hace como mucho cada 120 ms, o de inmediato
    // al retroceder o llegar al final. El tramo que falta lo cubre la punta, que es liviana.
    const now = performance.now();
    const rl = routeLine;
    if (frac < rl.shown || (frac >= 1 && rl.shown < 1) || (now - rl.at > 120 && frac - rl.shown > 0.0003) || rl.shown < 0) {
      rl.shown = frac;
      rl.at = now;
      const grad = routeGradient({ turn: rl.turn, upTo: frac });
      map.setPaintProperty('route-line', 'line-gradient', grad);
      map.setPaintProperty('route-glow', 'line-gradient', grad);
      map.setPaintProperty('route-halo', 'line-gradient', routeGradient({ solid: 'rgba(3,16,24,0.45)', upTo: frac }));
    }
    const tip = sliceLine(rl.line, rl.shown, frac);
    map.getSource('route-tip')?.setData(tip.length >= 2 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: tip } } : EMPTY);
    const color = colorAt(frac, rl.turn);
    if (color !== rl.tipColor) {
      rl.tipColor = color;
      map.setPaintProperty('tip-line', 'line-color', color);
      map.setPaintProperty('tip-glow', 'line-color', color);
    }
  }

  function applyHere(point) {
    map.getSource('here')?.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
    });
  }

  function applyEnds(points) {
    const feats = [];
    if (points.length >= 2) {
      const a = points[0];
      const b = points[points.length - 1];
      feats.push({ type: 'Feature', properties: { k: 'start' }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } });
      feats.push({ type: 'Feature', properties: { k: 'end' }, geometry: { type: 'Point', coordinates: [b.lon, b.lat] } });
    }
    map.getSource('ends')?.setData({ type: 'FeatureCollection', features: feats });
  }

  let photoMarkers = [];
  return {
    map,
    // Fotos sobre el mapa: [{ lat, lon, url, onClick }]. Lista vacía las quita.
    setPhotos(list) {
      for (const mk of photoMarkers) mk.remove();
      photoMarkers = list.map((ph, i) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = ph.video ? 'map-ph is-video' : 'map-ph';
        el.setAttribute('aria-label', ph.video ? `Ver video ${i + 1}` : `Ver foto ${i + 1}`);
        el.innerHTML = `<img alt="" src="${ph.url}">`;
        el.addEventListener('click', (e) => { e.stopPropagation(); ph.onClick?.(); });
        return new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([ph.lon, ph.lat]).addTo(map);
      });
    },
    setTrack(points) {
      pendingTrack = points;
      if (ready) applyTrack(points);
    },
    setHere(point) {
      if (!point) return;
      pendingHere = point;
      if (ready) applyHere(point);
    },
    setExtra(from, to) {
      pendingExtra = from && to ? [{ from, to, dot: to }] : [];
      if (ready) applyExtra(pendingExtra);
    },
    setExtras(list) {
      pendingExtra = list;
      if (ready) applyExtra(pendingExtra);
    },
    setEnds(points) {
      pendingEnds = points;
      if (ready) applyEnds(points);
    },
    fitTrack(points) {
      if (points.length < 2) return;
      let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const p of points) {
        if (p.lon < w) w = p.lon;
        if (p.lon > e) e = p.lon;
        if (p.lat < s) s = p.lat;
        if (p.lat > n) n = p.lat;
      }
      map.fitBounds(
        [[w, s], [e, n]],
        { padding: { top: 80, bottom: 240, left: 40, right: 40 }, maxZoom: 16, duration: 700 },
      );
    },
    // Centra el mapa en la ubicación del usuario y muestra su punto.
    locate(point, { zoom = 15 } = {}) {
      pendingHere = point;
      if (ready) applyHere(point);
      const phone = window.innerWidth < 900;
      map.flyTo({
        center: [point.lon, point.lat],
        zoom: Math.max(map.getZoom(), zoom),
        duration: 1000,
        padding: phone ? { top: 80, bottom: Math.round(window.innerHeight * 0.66), left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 },
      });
    },
    // Activa el relieve 3D (exageración 1.6) y el cielo. Si la red no da el relieve, el mapa sigue plano.
    setTerrain(on) {
      const apply = () => {
        if (!map.getSource('dem')) {
          map.addSource('dem', {
            type: 'raster-dem',
            tiles: DEM_TILES,
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 13,
            attribution: 'Relieve: Mapzen / AWS Open Data',
          });
        }
        map.setTerrain(on ? { source: 'dem', exaggeration: 1.3 } : null);
        if (map.setSky) {
          // cielo de día con bruma clara en el horizonte, igual que en los videos (antes era casi negro)
          map.setSky(on ? {
            'sky-color': '#0c2340',
            'horizon-color': '#a9c9e6',
            'fog-color': '#cfdfec',
            'sky-horizon-blend': 0.55,
            'horizon-fog-blend': 0.6,
            'fog-ground-blend': 0.55,
            'atmosphere-blend': 0.85,
          } : {});
        }
      };
      whenLayersReady(apply);
    },
    // Vista 3D: imagen satelital y relieve en lugar del mapa plano, y la línea más gruesa.
    // Al salir vuelve el mapa de siempre.
    setFlyMode(on) {
      cam = null;
      const apply = () => {
        if (!map.getSource('dem')) {
          map.addSource('dem', { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 13 });
        }
        if (!map.getSource('sat')) {
          map.addSource('sat', { type: 'raster', tiles: SAT_TILES, tileSize: 256, maxzoom: 19, attribution: 'Imágenes © Esri, Maxar, Earthstar Geographics' });
          map.addLayer({ id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-contrast': 0.08, 'raster-saturation': 0.12, 'raster-brightness-max': 0.97 } }, 'track-casing');
          map.addLayer({
            id: 'relief',
            type: 'hillshade',
            source: 'dem',
            paint: { 'hillshade-exaggeration': 0.3, 'hillshade-shadow-color': '#06140b', 'hillshade-highlight-color': '#fff6dc', 'hillshade-accent-color': '#0d2214' },
          }, 'track-casing');
        }
        const vis = (id, v) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', v);
        // En 3D no se mezcla el mapa de calles con el satélite: mientras una zona carga se ve un
        // tono tierra neutro (nunca negro ni un parche de calles), que la bruma funde con el horizonte.
        vis('osm', on ? 'none' : 'visible');
        map.setPaintProperty('bg', 'background-color', on ? '#4a4c3e' : '#0b0f13');
        vis('sat', on ? 'visible' : 'none');
        vis('relief', on ? 'visible' : 'none');
        // en 3D se reemplaza la línea por tramos (con quiebres) por la línea continua de ida y vuelta
        flyOn = on;
        if (on) applyRoute();
        for (const id of ['route-glow', 'route-halo', 'route-line', 'tip-glow', 'tip-halo', 'tip-line', 'rider-halo', 'rider-dot']) vis(id, on ? 'visible' : 'none');
        if (!on) {
          map.getSource('rider')?.setData(EMPTY);
          map.getSource('route-tip')?.setData(EMPTY);
          routeLine = null;
        }
        vis('track-line', on ? 'none' : 'visible');
        vis('track-casing', on ? 'none' : 'visible');
      };
      // Antes esperaba un 'idle' que nunca llegaba: la cámara 3D se mueve en cada cuadro,
      // así que el satélite no se activaba nunca y se veía el mapa gris oscuro.
      whenLayersReady(apply);
    },
    // Coloca la cámara sobre un punto de la ruta, con rumbo y vista inclinada. Suavizada entre cuadros.
    camera(c) {
      cam = smoothCamera(cam, c);
      map.getSource('rider')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [c.lon, c.lat] } });
      if (routeLine && c.km != null) revealRoute(routeLine.line.fracAt(c.km * 1000));
      map.jumpTo({ center: [cam.lon, cam.lat], bearing: cam.bearing, pitch: 58, zoom: 15.4 });
    },
    // Espera a que las teselas visibles estén cargadas (o hasta `ms`). Sirve para no arrancar el 3D a medias.
    waitTiles(ms = 5000) {
      return new Promise((resolve) => {
        const t0 = performance.now();
        const check = () => {
          let done = false;
          try { done = map.areTilesLoaded(); } catch { done = true; }
          if (done || performance.now() - t0 > ms) resolve(done);
          else setTimeout(check, 150);
        };
        setTimeout(check, 250);
      });
    },
    // Señala un punto de la ruta y acerca el mapa a él.
    focus(point) {
      if (!ready || !point) return;
      map.getSource('pin')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [point.lon, point.lat] } });
      map.flyTo({ center: [point.lon, point.lat], zoom: 16, duration: 1100, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
    },
    followHere(point) {
      map.easeTo({ center: [point.lon, point.lat], duration: 600 });
    },
  };
}
