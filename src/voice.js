// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Elección de la voz para los avisos hablados: español latinoamericano primero, el de España al final.
// Funciones puras sobre la lista de speechSynthesis.getVoices().

// Orden de preferencia por región. Chile y Latinoamérica primero; España solo si no hay otra.
const REGION_RANK = { CL: 0, 419: 1, US: 2, MX: 3, CO: 4, AR: 5, PE: 6, VE: 7, UY: 8 };
const REGION_NAME = { CL: 'Chile', 419: 'Latinoamérica', US: 'Estados Unidos', MX: 'México', CO: 'Colombia', AR: 'Argentina', PE: 'Perú', VE: 'Venezuela', UY: 'Uruguay', ES: 'España' };
// Voces de fantasía del iPhone (suenan a caricatura): solo si no hay otra de la misma región.
const NOVELTY = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|abuel[oa])\b/i;

const norm = (lang) => String(lang || '').replace('_', '-');
const regionOf = (lang) => norm(lang).split('-')[1]?.toUpperCase() || '';

export const isSpanish = (v) => /^es\b/i.test(norm(v.lang));

/** Puntaje de una voz: menor es mejor. */
export function voiceScore(v) {
  const r = regionOf(v.lang);
  let s = r === 'ES' ? 50 : (REGION_RANK[r] ?? 9) * 4;
  if (NOVELTY.test(v.name)) s += 3;
  if (/mejorad|enhanced|premium|natural/i.test(v.name)) s -= 1; // las de mejor calidad, primero
  if (v.localService === false) s += 1; // las que no dependen de internet, primero
  return s;
}

/** Voces en español ordenadas de la más a la menos recomendada. */
export function spanishVoices(voices) {
  return voices.filter(isSpanish).sort((a, b) => voiceScore(a) - voiceScore(b) || a.name.localeCompare(b.name));
}

/** La voz a usar: la elegida por el rider si existe; si no, la mejor latinoamericana. */
export function pickVoice(voices, savedName) {
  const list = spanishVoices(voices);
  return (savedName && list.find((v) => v.name === savedName)) || list[0] || null;
}

/** Texto para el selector: nombre y país. */
export function voiceLabel(v) {
  const name = v.name
    .replace(/\s*\(.*\)\s*$/, '')      // "Eddy (Español (México))" → "Eddy"
    .replace(/\s+-\s+Spanish.*$/i, '')   // "Microsoft Helena - Spanish (Spain)" → "Microsoft Helena"
    .replace(/^(Microsoft|Google)\s+/i, '')
    .trim();
  const r = regionOf(v.lang);
  return `${name} · ${REGION_NAME[r] || r || 'español'}`;
}

/**
 * Una frase de ánimo no se lee de corrido: se parte en golpes de voz. Los gritos (¡…!) van más agudos
 * y rápidos, y suben hacia el remate; lo que no es grito va calmado. Así no suena plano.
 */
export function cheerBeats(line) {
  const parts = String(line).match(/¡[^!]*!|[^¡!.]+\.?/g)?.map((s) => s.trim()).filter(Boolean) || [];
  const shouts = parts.filter((s) => s.startsWith('¡')).length;
  let k = 0;
  return parts.map((text) => {
    if (!text.startsWith('¡')) return { text, rate: 0.98, pitch: 1 };
    const up = shouts > 1 ? k / (shouts - 1) : 1;
    k += 1;
    return { text, rate: +(1.08 + 0.08 * up).toFixed(2), pitch: +(1.15 + 0.17 * up).toFixed(2) };
  });
}
