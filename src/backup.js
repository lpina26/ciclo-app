// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Recordatorio de respaldo: un ride borrado por error o un cambio de equipo no debe costar el historial.
export const BACKUP_EVERY_MS = 7 * 24 * 3600000; // con esta antigüedad se pide un respaldo nuevo
export const REMIND_EVERY_MS = 24 * 3600000;     // como mucho un aviso por día

/** ¿Conviene avisar del respaldo ahora? Sólo si hay rides, y sin repetir el aviso dentro del mismo día. */
export function backupDue({ ridesCount, lastBackupAt = 0, lastRemindedAt = 0, now = Date.now() }) {
  if (!(ridesCount > 0)) return false;
  if (now - lastBackupAt < BACKUP_EVERY_MS) return false;
  return now - lastRemindedAt >= REMIND_EVERY_MS;
}

/** Frase corta con la antigüedad del último respaldo descargado. */
export function backupAgeText(lastBackupAt, now = Date.now()) {
  if (!lastBackupAt) return 'Aún no has descargado un respaldo.';
  const days = Math.floor((now - lastBackupAt) / 86400000);
  if (days < 1) return 'Último respaldo: hoy.';
  if (days === 1) return 'Último respaldo: hace 1 día.';
  return `Último respaldo: hace ${days} días.`;
}
