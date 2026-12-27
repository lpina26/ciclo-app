// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Hace sonar las frases grabadas de la radio. Nada de aquí lanza errores ni espera a nadie: si un audio
// falta o el teléfono no deja sonar, hay silencio (nunca la voz sintética) y el ride sigue igual.
//
// Se usa Web Audio y no <audio>: los clips quedan decodificados en memoria y suenan sin red, y en iPhone se mezclan
// con tu música en vez de pausarla. No se toca navigator.audioSession: "playback" pausaría la música y
// "transient" se reporta mudo en algunas versiones de iOS. A cambio, el modo silencio del iPhone calla la radio.

const WAIT_MS = 8000;       // más que esto detrás de otro aviso, la frase ya no viene al caso
const POLL_MS = 100;
const RETRY_MS = 60000;     // un clip que falló se vuelve a pedir pasado este tiempo
const LOAD_MS = 20000;
const WAKE_EVERY_MS = 3000;
const FADE_S = 0.12;
const TOUCHES = ['pointerup', 'touchend', 'click', 'keydown']; // en iPhone, apoyar el dedo no habilita el audio: soltarlo sí

export class RadioPlayer {
  constructor({
    ids = () => [],           // frases que existen en una voz
    voice = 'el',
    url = (id, v) => `./audio/radio/${v}/${id}.m4a`,
    makeContext = () => new (window.AudioContext || window.webkitAudioContext)(),
    fetchFn = (u) => fetch(u),
    speaking = () => false,   // ¿hay un aviso hablado sonando?
    target = globalThis.document,
    clock = () => performance.now(),
    sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); }),
  } = {}) {
    Object.assign(this, { ids, voice, url, makeContext, fetchFn, speaking, target, clock, sleep });
    this.ctx = null;
    this.clips = new Map();   // id → { p, buf, failedAt }
    this.job = null;          // frase en curso: esperando o sonando
    this.wokeAt = -Infinity;
    this.armed = false;
    this.onTouch = () => this.#open();
  }

  get busy() { return !!this.job; }

  /** Dentro de un toque del rider: habilita el audio y deja los clips listos. */
  unlock() {
    this.#arm(); // si el toque no bastó, el siguiente lo intenta de nuevo
    this.#open();
    this.#preload();
  }

  /** Cambia de voz: lo cargado de la otra se olvida, así nunca se mezclan. */
  setVoice(voice) {
    if (voice === this.voice) return;
    this.stop();
    this.voice = voice;
    this.clips = new Map();
    this.preloading = null;
  }

  /** ¿Puede sonar ahora? Si iOS suspendió el audio (llamada, Siri), intenta retomarlo. */
  ready() {
    try {
      if (this.ctx?.state === 'running') return true;
      if (this.clock() - this.wokeAt < WAKE_EVERY_MS) return false;
      this.wokeAt = this.clock();
      this.unlock();
    } catch { /* sin audio */ }
    return false;
  }

  /** ¿Está decodificado? Si no, lo pide para la próxima. */
  has(id) {
    if (!this.ids(this.voice).includes(id)) return false;
    this.#load(id);
    return !!this.clips.get(id)?.buf;
  }

  /** Suena apenas termine el aviso en curso, a lo más en 8 s. true si llegó a sonar; nunca falla. */
  async play(id, { ok = () => true, waitMs = WAIT_MS } = {}) {
    if (this.job) return false;
    const job = { src: null };
    this.job = job;
    try {
      const t0 = this.clock();
      const late = () => this.clock() - t0 > waitMs;
      this.#load(id);
      while (this.speaking() || this.ctx?.state !== 'running' || !this.clips.get(id)?.buf) {
        if (this.clips.get(id)?.failedAt != null) return false;
        await this.sleep(POLL_MS);
        if (this.job !== job || late()) return false;
      }
      if (!ok()) return false;
      this.#start(job, this.clips.get(id).buf);
      return true;
    } catch {
      return false;
    } finally {
      if (this.job === job && !job.src) this.job = null;
    }
  }

  /** Empieza un aviso hablado: la frase que suena se corta suave. La que espera, sigue esperando. */
  hush() {
    const job = this.job;
    if (!job?.src) return;
    this.job = null;
    clearTimeout(job.timer);
    try {
      const t = this.ctx.currentTime;
      job.gain.gain.setValueAtTime(1, t);
      job.gain.gain.linearRampToValueAtTime(0, t + FADE_S);
      job.src.stop(t + FADE_S);
    } catch { try { job.src.stop(); } catch { /* ya terminó */ } }
  }

  /** Silencio: corta la que suena y olvida la que espera. */
  stop() {
    this.hush();
    this.job = null;
  }

  /** Terminó el ride: además suelta el audio del teléfono para no gastar batería. */
  rest() {
    this.stop();
    this.#disarm();
    try { this.ctx?.suspend?.()?.catch?.(() => {}); } catch { /* sin audio */ }
  }

  #start(job, buf) {
    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    src.buffer = buf;
    src.connect(gain);
    gain.connect(this.ctx.destination);
    const { ctx } = this;
    const from = ctx.currentTime;
    const end = () => {
      clearTimeout(job.timer);
      if (this.job === job) this.job = null;
    };
    src.onended = end;
    src.start();
    job.src = src;
    job.gain = gain;
    // si iOS no avisa el final, la radio no queda ocupada para siempre; y si el audio quedó pegado
    // (dice que suena pero su reloj no avanza), se abre uno nuevo
    job.timer = setTimeout(() => {
      end();
      if (this.ctx === ctx && ctx.state === 'running' && !(ctx.currentTime > from)) {
        try { ctx.close?.()?.catch?.(() => {}); } catch { /* ya cerrado */ }
        this.ctx = null;
      }
    }, (buf.duration || 0) * 1000 + 2000);
    job.timer.unref?.();
  }

  #open() {
    try {
      if (!this.ctx || this.ctx.state === 'closed') this.ctx = this.makeContext();
      const { ctx } = this;
      if (ctx.state === 'running') { this.#disarm(); return; }
      ctx.resume()?.then?.(() => { if (ctx.state === 'running') this.#disarm(); }, () => {});
      // Safari antiguo solo se habilita si algo suena en el mismo toque
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, 22050);
      s.connect(ctx.destination);
      s.start();
    } catch { /* sin audio: la radio calla */ }
  }

  #arm() {
    if (this.armed) return;
    this.armed = true;
    for (const ev of TOUCHES) this.target?.addEventListener?.(ev, this.onTouch, true);
  }

  #disarm() {
    if (!this.armed) return;
    this.armed = false;
    for (const ev of TOUCHES) this.target?.removeEventListener?.(ev, this.onTouch, true);
  }

  // de a uno: no compite con el mapa ni llena la memoria de golpe
  async #preload() {
    const { clips } = this;
    if (this.preloading === clips) return;
    this.preloading = clips;
    for (const id of this.ids(this.voice)) {
      if (this.clips !== clips) return; // cambió la voz: ya va otra carga
      await this.#load(id);
    }
    if (this.preloading === clips) this.preloading = null;
  }

  // Se descarga y decodifica una sola vez por sesión. La promesa nunca falla.
  #load(id) {
    const c = this.clips.get(id);
    if (c && (c.failedAt == null || this.clock() - c.failedAt < RETRY_MS)) return c.p;
    const clip = { buf: null, failedAt: null };
    this.clips.set(id, clip);
    let timer;
    const slow = new Promise((_, no) => { timer = setTimeout(() => no(new Error('lento')), LOAD_MS); timer.unref?.(); });
    clip.p = Promise.race([this.#fetchClip(id), slow])
      .then((buf) => { clip.buf = buf; }, () => { clip.failedAt = this.clock(); })
      .finally(() => clearTimeout(timer));
    return clip.p;
  }

  async #fetchClip(id) {
    const res = await this.fetchFn(this.url(id, this.voice));
    if (!res.ok) throw new Error(`${id}: ${res.status}`);
    const data = await res.arrayBuffer();
    if (!this.ctx) this.ctx = this.makeContext();
    return new Promise((ok, no) => { // Safari antiguo responde por función y no por promesa
      this.ctx.decodeAudioData(data, ok, no)?.then?.(ok, no);
    });
  }
}
