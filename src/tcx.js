// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Lector TCX (Garmin Connect, Polar, Samsung Health): puntos con pulso, cadencia y potencia.

const num = (re, s) => {
  const m = re.exec(s);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
};

export function isTcx(text) {
  return /<TrainingCenterDatabase\b/.test(text);
}

export function parseTcx(text) {
  const points = [];
  const re = /<(?:\w+:)?Trackpoint\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Trackpoint>/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const b = m[1];
    const lat = num(/<(?:\w+:)?LatitudeDegrees>([^<]+)</, b);
    const lon = num(/<(?:\w+:)?LongitudeDegrees>([^<]+)</, b);
    const time = /<(?:\w+:)?Time>([^<]+)</.exec(b)?.[1];
    if (lat == null || lon == null || !time) continue; // puntos sin posición (rodillo) no forman ruta
    points.push({
      lat,
      lon,
      ele: num(/<(?:\w+:)?AltitudeMeters>([^<]+)</, b),
      t: Date.parse(time),
      acc: null,
      hr: num(/<(?:\w+:)?HeartRateBpm\b[^>]*>\s*<(?:\w+:)?Value>([^<]+)</, b),
      cad: num(/<(?:\w+:)?Cadence>([^<]+)</, b),
      pw: num(/<(?:\w+:)?Watts>([^<]+)</, b),
    });
  }
  return points.filter((p) => Number.isFinite(p.t));
}
