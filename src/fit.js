// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Lector de archivos FIT (Garmin, Coros, Wahoo, Suunto, Wear OS): extrae los puntos del recorrido
// con pulso, cadencia y potencia. Formato binario documentado en el FIT SDK; implementación propia.

const FIT_EPOCH_S = 631065600; // 1989-12-31T00:00:00Z en segundos Unix
const SEMI_TO_DEG = 180 / 2 ** 31;
const RECORD = 20;              // mensaje global "record": un punto del recorrido

// Campos del mensaje record que usamos: número → [nombre, lector]
const FIELDS = {
  253: 'ts',
  0: 'lat',
  1: 'lon',
  2: 'alt',
  78: 'ealt',
  3: 'hr',
  4: 'cad',
  7: 'pw',
};

// Lee un valor según su tamaño y signo; null si es el valor "inválido" del protocolo.
function readValue(view, off, size, baseType, le) {
  const signed = (baseType & 0x1f) === 0x05 || (baseType & 0x1f) === 0x03 || (baseType & 0x1f) === 0x01;
  if (size === 1) {
    const v = signed ? view.getInt8(off) : view.getUint8(off);
    return v === (signed ? 0x7f : 0xff) ? null : v;
  }
  if (size === 2) {
    const v = signed ? view.getInt16(off, le) : view.getUint16(off, le);
    return v === (signed ? 0x7fff : 0xffff) ? null : v;
  }
  if (size === 4) {
    const v = signed ? view.getInt32(off, le) : view.getUint32(off, le);
    return v === (signed ? 0x7fffffff : 0xffffffff) ? null : v;
  }
  return null;
}

export function isFit(buffer) {
  if (!buffer || buffer.byteLength < 12) return false;
  const b = new Uint8Array(buffer, 8, 4);
  return String.fromCharCode(...b) === '.FIT';
}

export function parseFit(buffer) {
  if (!isFit(buffer)) throw new Error('No es un archivo FIT');
  const view = new DataView(buffer);
  const headerSize = view.getUint8(0);
  const dataSize = view.getUint32(4, true);
  const end = Math.min(buffer.byteLength, headerSize + dataSize);
  const defs = {};
  const points = [];
  let off = headerSize;
  let lastTs = null;

  while (off < end) {
    const h = view.getUint8(off);
    off += 1;

    if (h & 0x80) {
      // cabecera comprimida: mensaje de datos con marca de tiempo relativa (5 bits)
      const local = (h >> 5) & 0x03;
      const offset = h & 0x1f;
      const def = defs[local];
      if (!def) throw new Error('FIT dañado: datos sin definición');
      if (lastTs != null) {
        lastTs = (lastTs & ~0x1f) + offset + (offset >= (lastTs & 0x1f) ? 0 : 0x20);
      }
      off = readData(view, off, def, lastTs, points, (ts) => (lastTs = ts));
      continue;
    }

    if (h & 0x40) {
      // mensaje de definición
      const local = h & 0x0f;
      const hasDev = (h & 0x20) !== 0;
      const le = view.getUint8(off + 1) === 0;
      const global = view.getUint16(off + 2, le);
      const nFields = view.getUint8(off + 4);
      off += 5;
      const fields = [];
      for (let i = 0; i < nFields; i++) {
        fields.push({ num: view.getUint8(off), size: view.getUint8(off + 1), type: view.getUint8(off + 2) });
        off += 3;
      }
      let devBytes = 0;
      if (hasDev) {
        const nDev = view.getUint8(off);
        off += 1;
        for (let i = 0; i < nDev; i++) {
          devBytes += view.getUint8(off + 1);
          off += 3;
        }
      }
      defs[local] = { global, le, fields, devBytes };
      continue;
    }

    const def = defs[h & 0x0f];
    if (!def) throw new Error('FIT dañado: datos sin definición');
    off = readData(view, off, def, null, points, (ts) => (lastTs = ts));
  }

  return points
    .filter((p) => p.lat != null && p.lon != null && p.t != null)
    .sort((a, b) => a.t - b.t);
}

function readData(view, off, def, compressedTs, points, setTs) {
  const rec = {};
  let o = off;
  for (const f of def.fields) {
    const name = def.global === RECORD ? FIELDS[f.num] : f.num === 253 ? 'ts' : null;
    if (name) {
      const v = readValue(view, o, f.size, f.type, def.le);
      if (v != null) rec[name] = v;
    }
    o += f.size;
  }
  o += def.devBytes;
  if (rec.ts != null) setTs(rec.ts);
  if (def.global === RECORD) {
    const ts = rec.ts ?? compressedTs;
    const altRaw = rec.ealt ?? rec.alt;
    points.push({
      lat: rec.lat != null ? rec.lat * SEMI_TO_DEG : null,
      lon: rec.lon != null ? rec.lon * SEMI_TO_DEG : null,
      ele: altRaw != null ? altRaw / 5 - 500 : null,
      t: ts != null ? (ts + FIT_EPOCH_S) * 1000 : null,
      acc: null,
      hr: rec.hr ?? null,
      cad: rec.cad ?? null,
      pw: rec.pw ?? null,
    });
  }
  return o;
}
