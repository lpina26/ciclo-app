// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Perfil de altitud a lo largo del recorrido, como trazo SVG. Función pura.
import { haversine } from './metrics.js';

// Devuelve null si no hay altitud suficiente para dibujar un perfil.
export function elevationPath(points, width = 400, height = 90) {
  const samples = [];
  let dist = 0;
  let prev = null;
  for (const p of points) {
    if (prev) dist += haversine(prev, p);
    prev = p;
    if (p.ele != null) samples.push([dist, p.ele]);
  }
  if (samples.length < 2 || dist === 0) return null;

  const minE = Math.min(...samples.map((s) => s[1]));
  const maxE = Math.max(...samples.map((s) => s[1]));
  const span = Math.max(maxE - minE, 20); // un relieve plano no se ve exagerado
  const x = (d) => (d / dist) * width;
  const y = (e) => height - ((e - minE) / span) * height;

  const line = samples
    .map(([d, e], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)} ${y(e).toFixed(1)}`)
    .join('');
  return {
    line,
    area: `${line}L${width} ${height}L0 ${height}Z`,
    minE,
    maxE,
    totalM: dist,
  };
}
