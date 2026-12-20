// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Generación y lectura básica de GPX 1.1. Sin dependencias de navegador.

const escapeXml = (s) =>
  String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);

export function toGpx(points, { name = 'Ride' } = {}) {
  const trkpts = points
    .map((p) => {
      const ele = p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : '';
      const time = `<time>${new Date(p.t).toISOString()}</time>`;
      return `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${ele}${time}</trkpt>`;
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Rodada App" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escapeXml(name)}</name></metadata>`,
    '  <trk>',
    `    <name>${escapeXml(name)}</name>`,
    '    <type>cycling</type>',
    '    <trkseg>',
    trkpts,
    '    </trkseg>',
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n');
}

// Lee <trkpt> de un GPX. Sirve para archivos exportados por apps de ciclismo.
// Es un lector simple: no interpreta todo XML, sólo los atributos y etiquetas de trkpt.
// Valor numérico de un sensor (pulso, cadencia, potencia) dentro de las extensiones del punto.
function sensor(re, body) {
  const v = parseFloat(re.exec(body)?.[1]);
  return Number.isFinite(v) ? v : null;
}

export function parseGpx(text) {
  const points = [];
  // Un trkpt es autocerrado (/>) o tiene cuerpo hasta su </trkpt>. El grupo lazy evita
  // que un trkpt autocerrado se trague al siguiente.
  const re = /<trkpt\b([^>]*?)\s*(?:\/>|>([\s\S]*?)<\/trkpt>)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const attrs = m[1] ?? '';
    const body = m[2] ?? '';
    const lat = parseFloat(/lat=["']([^"']+)["']/.exec(attrs)?.[1]);
    const lon = parseFloat(/lon=["']([^"']+)["']/.exec(attrs)?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleRaw = /<ele>([^<]+)<\/ele>/.exec(body)?.[1];
    const timeRaw = /<time>([^<]+)<\/time>/.exec(body)?.[1];
    points.push({
      lat,
      lon,
      ele: eleRaw != null ? parseFloat(eleRaw) : null,
      t: timeRaw ? Date.parse(timeRaw) : null,
      acc: null,
      hr: sensor(/<(?:\w+:)?(?:hr|heartrate)>([^<]+)</i, body),
      cad: sensor(/<(?:\w+:)?cad(?:ence)?>([^<]+)</i, body),
      pw: sensor(/<(?:\w+:)?(?:power|watts)>([^<]+)</i, body),
    });
  }
  return points;
}
