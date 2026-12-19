// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Contenido del taller: guías de básico a avanzado, averías en ruta, seguridad y cursos.
// Datos estáticos; no requieren conexión. Los enlaces abren sitios externos.

export const LEVELS = [
  { key: 'basico', label: 'Básico', items: [
    { title: 'Presión de los neumáticos', steps: [
      'Lee la presión mínima y máxima impresa en el flanco de la cubierta.',
      'Mide con el manómetro de la bomba con la bici fría, antes de salir.',
      'Ajusta según tu peso y el terreno: más presión en asfalto liso, menos en ripio.'],
      tip: 'Si al apretar la cubierta con el pulgar cede mucho, infla antes de rodar.' },
    { title: 'Limpiar y lubricar la cadena', steps: [
      'Limpia la cadena con un trapo y desengrasante para quitar barro y arena.',
      'Pon una gota de lubricante en cada eslabón mientras pedaleas hacia atrás.',
      'Quita el exceso con un trapo: el lubricante sobrante junta polvo.'],
      tip: 'Hazlo cada 100 a 200 km, o después de rodar con lluvia.' },
    { title: 'Revisar los frenos', steps: [
      'Aprieta la palanca: el freno debe frenar antes de llegar al manillar.',
      'Las pastillas no deben rozar el aro; revisa que estén rectas.',
      'Si el freno responde tarde, ajusta la tensión del cable con el tornillo del mismo freno.'] },
    { title: 'Cambiar la cámara (tubo)', steps: [
      'Desmonta la rueda y saca la cubierta con palancas, sin pellizcar la cámara.',
      'Revisa el interior de la cubierta y busca el objeto que causó el pinchazo.',
      'Infla un poco la cámara nueva antes de montarla, para que no se pellizque.',
      'Monta la cubierta y completa la presión indicada en el flanco.'] },
  ] },
  { key: 'intermedio', label: 'Intermedio', items: [
    { title: 'Ajustar el cambio trasero', steps: [
      'Pon la cadena en el plato del medio y el piñón del medio.',
      'Ajusta los tornillos H (tope alto) y L (tope bajo) para que la cadena no caiga ni roce.',
      'Tensa el cable hasta que los cambios entren limpios en todas las marchas.'] },
    { title: 'Medir el desgaste de la cadena', steps: [
      'Usa un medidor de desgaste en varios puntos de la cadena.',
      'Si el indicador marca 0,75 o más, reemplázala.',
      'Cambiar la cadena a tiempo protege el piñón y el plato.'] },
    { title: 'Centrar la rueda', steps: [
      'Gira la rueda y mira la distancia del aro a la pinza de freno o a la horquilla.',
      'Ajusta los radios de a un cuarto de vuelta, de a poco.',
      'Aprieta los radios por igual para que la tensión quede pareja.'],
      tip: 'Para trabajos con llave de radios, un taller puede enseñarte la técnica en una sola sesión.' },
  ] },
  { key: 'avanzado', label: 'Avanzado', items: [
    { title: 'Ajustar los rodamientos de la dirección', steps: [
      'Aprieta el freno delantero y empuja la bici hacia adelante y atrás.',
      'Si notas golpes o juego, afloja el tornillo de la potencia lo justo para quitarlo.',
      'No lo dejes tan apretado que la dirección quede dura.'] },
    { title: 'Purgar frenos hidráulicos', steps: [
      'Sigue el manual del fabricante: el procedimiento depende de cada modelo.',
      'Usa solo el líquido que indica el fabricante (DOT o mineral según el sistema).',
      'Nunca reutilices líquido abierto ni lo mezcles con otro tipo.'] },
    { title: 'Montaje tubeless', steps: [
      'Usa una llanta compatible y cinta de fondo de llanta bien sellada.',
      'Aplica sellante dentro de la cubierta y monta con presión alta al inicio, para que el talón asiente.',
      'Revisa el sellante cada pocos meses y repón si pierde.'] },
    { title: 'Cambiar el cassette', steps: [
      'Retira la rueda trasera y usa un extractor de cassette con llave de cadena.',
      'Instala el piñón nuevo con el torque que indique el fabricante.',
      'Cambia la cadena junto con el cassette para no desgastar el nuevo.'] },
  ] },
  { key: 'ruta', label: 'En ruta', items: [
    { title: 'Pinchazo', steps: [
      'Detente en un lugar seguro y saca la rueda.',
      'Saca la cubierta, revisa el interior y localiza el objeto.',
      'Cambia la cámara o pon un parche, y vuelve a montar con la presión correcta.'],
      videos: [
        { label: 'BikeRadar: cómo reparar un pinchazo (video)', url: 'https://www.bikeradar.com/advice/workshop/how-to-fix-a-puncture-video/' },
        { label: 'Trek: cómo reparar un pinchazo', url: 'https://www.trekbikes.com/road_buyers_guide/fix_a_flat/' },
      ] },
    { title: 'La cadena se salió', steps: [
      'Detente, pon la bici en un lugar seguro y no toques la cadena con los dedos.',
      'Gira la biela hacia atrás con el pedal para que la cadena vuelva al plato.',
      'Si no vuelve, sujétala con la mano y colócala en el plato más grande, por la parte baja.'],
      videos: [
        { label: 'Sheldon Brown: cadena que se sale', url: 'https://www.sheldonbrown.com/chain-drop.html' },
      ] },
    { title: 'Cadena rota', steps: [
      'Si llevas un eslabón rápido (quick link), colócalo para unir los dos extremos.',
      'Pedalea con cuidado para comprobar que la cadena gira sin trabarse.',
      'Si no tienes eslabón, vuelve empujando la bici hasta un lugar con ayuda.'] },
  ] },
  { key: 'seguridad', label: 'Seguridad', checklist: [
    'Casco bien ajustado y sin grietas',
    'Luz delantera blanca y trasera roja, encendidas de día y de noche',
    'Ropa o accesorios de alta visibilidad',
    'Timbre o voz para avisar a peatones y ciclistas',
    'Frenos probados antes de salir',
    'Presión de los neumáticos revisada',
    'Kit de reparación: cámara de repuesto, palancas, bomba o cartucho de CO₂, multiherramienta y parche',
    'Agua y algo de comida',
    'Celular cargado y un contacto de emergencia',
    'Ruta conocida y alguien que sepa dónde vas',
    'Audífonos con un solo oído o a volumen bajo',
    'Señalizar los giros con la mano',
    'Circular en el sentido del tránsito y respetar los semáforos',
  ] },
  { key: 'cursos', label: 'Cursos', courses: [
    { title: 'Mantenimiento de bicicletas', provider: 'Alison (gratuito, básico)', url: 'https://alison.com/es/curso/mantenimiento-de-bicicletas' },
    { title: 'Anatomía y mantenimiento de la bicicleta', provider: 'Alison (gratuito, básico)', url: 'https://alison.com/es/curso/anatomia-y-mantenimiento-de-la-bicicleta' },
    { title: 'Park Tool School', provider: 'Presencial, niveles novato, intermedio y avanzado. El precio lo fija cada taller.', url: 'https://www.parktool.com/park-tool-school' },
    { title: 'Reparar un pinchazo paso a paso', provider: 'REI (guía con video)', url: 'https://www.rei.com/learn/expert-advice/flat-tire' },
    { title: 'Bike Repair Guide (repositorio abierto)', provider: 'flokoe en GitHub. Código MIT, contenido CC BY-SA 4.0. Enlace externo.', url: 'https://github.com/flokoe/bike-repair-guide' },
  ] },
];
