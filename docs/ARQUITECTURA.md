# Rodada: arquitectura y reglas de desarrollo

## Decisiones tomadas

- **Código propio, escrito desde cero.** No se copia código, nombres de funciones ni estructura de Fogline. El diseño parte de la especificación de este documento, no del código ajeno.
- **Formatos abiertos:** GPX 1.1 para exportar e importar. OpenStreetMap para mapas y calles.
- **Plataforma inicial: PWA (web instalable).** Es la vía más barata para validar con ciclistas en Android e iOS. Limitación conocida: en iOS no hay GPS confiable en segundo plano ni Web Bluetooth. Si el registro en segundo plano se vuelve crítico, se migra a nativo (Flutter o Kotlin/Swift) reutilizando este diseño.
- **Región inicial: Chile (Santiago).** Los datos de calles se toman de OpenStreetMap de Chile.

## Alcance del MVP (Fase 1)

1. Grabar un ride con GPS, con distancia, tiempo, tiempo en movimiento, velocidad y desnivel.
2. Ver el recorrido sobre el mapa de OpenStreetMap.
3. Historial local del dispositivo.
4. Exportar GPX.

Fuera de esta fase: ruteo por ciclovías, puntaje de seguridad, potencia estimada, sensores Bluetooth, rodadas grupales, cuentas de usuario y servidor.

## Módulos

| Módulo | Responsabilidad | Estado |
|---|---|---|
| `src/metrics.js` | Cálculos puros: distancia, velocidad, desnivel con filtro de ruido | Fase 1 |
| `src/recorder.js` | Lectura de GPS y acumulación de puntos | Fase 1 |
| `src/gpx.js` | Generar y leer GPX | Fase 1 |
| `src/store.js` | Guardar rides en el navegador | Fase 1 |
| `src/map.js` | Mapa con MapLibre y capa de recorrido | Fase 1 |
| `src/app.js` | Conecta la interfaz con los módulos | Fase 1 |
| `src/routing/` | Ruteo por ciclovías (BRouter o Valhalla, autoalojado) | Fase 2 |
| `src/safety/` | Puntaje de seguridad por tramo a partir de OSM | Fase 2 |

## Reglas de cálculo

- **Distancia:** fórmula de Haversine entre puntos consecutivos. Se descartan saltos menores a 2 m (ruido) y saltos de GPS con precisión peor a 30 m.
- **Tiempo en movimiento:** se cuentan los intervalos con velocidad mayor a 1,5 km/h.
- **Desnivel:** se usa la altitud del GPS suavizada con una ventana corta. Solo cuenta un ascenso cuando supera un umbral de 3 m desde el último punto de referencia (filtro de histéresis), para no sumar ruido como subida.

## Reglas de desarrollo

- Sin dependencias de servidor en la Fase 1. Todo corre en el navegador.
- Los módulos de cálculo son funciones puras, para poder probarlas sin navegador.
- Cada decisión de datos (formato, precisión, umbral) queda documentada aquí.

## Parche local en vendor/maplibre-gl.js (5.6.0)

En `SourceCache.update`, el bucle `for (const e in l) this._tiles[e].clearFadeHold();` falla
con "Cannot read properties of undefined (reading 'clearFadeHold')" cuando una tesela raster
retenida sobre el relieve 3D ya no está en `_tiles`. El error corta ese cuadro (parpadeos en el
3D y en los videos). Se cambió a `this._tiles[e]&&this._tiles[e].clearFadeHold();`.
Al actualizar MapLibre, comprobar si la versión nueva ya lo corrige y quitar este parche.
