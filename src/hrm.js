// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Pulsómetro por Bluetooth (servicio estándar Heart Rate): bandas de pecho, brazaletes y relojes
// que transmiten el pulso. Funciona en Chrome para Android y escritorio; Safari de iPhone no tiene Web Bluetooth.

/** Lee la medición estándar (0x2A37): el bit 0 de las banderas dice si el valor es de 8 o 16 bits. */
export function parseHeartRate(view) {
  const flags = view.getUint8(0);
  return flags & 0x01 ? view.getUint16(1, true) : view.getUint8(1);
}

export function hasBluetooth() {
  return typeof navigator !== 'undefined' && !!navigator.bluetooth;
}

/**
 * Pide al usuario elegir el pulsómetro y se suscribe al pulso.
 * onBpm(bpm) por cada lectura; onLost() si se desconecta. Devuelve {name, disconnect}.
 */
export async function connectHrm({ onBpm, onLost }) {
  const device = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
  const server = await device.gatt.connect();
  const service = await server.getPrimaryService('heart_rate');
  const ch = await service.getCharacteristic('heart_rate_measurement');
  ch.addEventListener('characteristicvaluechanged', (e) => {
    const bpm = parseHeartRate(e.target.value);
    if (bpm > 25 && bpm < 250) onBpm(bpm);
  });
  await ch.startNotifications();
  device.addEventListener('gattserverdisconnected', () => onLost?.());
  return {
    name: device.name || 'Pulsómetro',
    disconnect: () => device.gatt.connected && device.gatt.disconnect(),
  };
}
