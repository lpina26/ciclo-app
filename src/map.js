// Mapa con MapLibre GL y capa de recorrido. Solo navegador.
// Fuente de teselas: OpenStreetMap. Antes de publicar a usuarios reales hay que
// cambiar a un proveedor de teselas propio o comercial (ver docs/ARQUITECTURA.md).

const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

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
      layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
    },
    center,
    zoom,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

  map.on('load', () => {
    map.addSource('track', {
      type: 'geojson',
      data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } },
    });
    map.addLayer({
      id: 'track-casing',
      type: 'line',
      source: 'track',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#04121a', 'line-width': 9, 'line-opacity': 0.55 },
    });
    map.addLayer({
      id: 'track-line',
      type: 'line',
      source: 'track',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#3be0a8', 'line-width': 4.5 },
    });
    map.addSource('here', {
      type: 'geojson',
      data: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: center } },
    });
    map.addLayer({
      id: 'here-halo',
      type: 'circle',
      source: 'here',
      paint: { 'circle-radius': 14, 'circle-color': '#3be0a8', 'circle-opacity': 0.18 },
    });
    map.addLayer({
      id: 'here-dot',
      type: 'circle',
      source: 'here',
      paint: {
        'circle-radius': 6,
        'circle-color': '#3be0a8',
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2.5,
      },
    });
    map.fire('ready-layers');
  });

  // Los datos que llegan antes de que el estilo cargue se guardan y se aplican al cargar.
  let ready = false;
  let pendingTrack = null;
  let pendingHere = null;
  map.on('ready-layers', () => {
    ready = true;
    if (pendingTrack) applyTrack(pendingTrack);
    if (pendingHere) applyHere(pendingHere);
  });

  function applyTrack(points) {
    map.getSource('track')?.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: points.map((p) => [p.lon, p.lat]) },
    });
  }

  function applyHere(point) {
    map.getSource('here')?.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
    });
  }

  return {
    map,
    setTrack(points) {
      pendingTrack = points;
      if (ready) applyTrack(points);
    },
    setHere(point) {
      if (!point) return;
      pendingHere = point;
      if (ready) applyHere(point);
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
    followHere(point) {
      map.easeTo({ center: [point.lon, point.lat], duration: 600 });
    },
  };
}
