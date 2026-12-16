/* Karaokê — pontuação pelo microfone.
   Não compara com a melodia original (não temos a melodia das músicas do YouTube): mede
     presença — quanto da música a pessoa cantou (peso 25%);
     afinação  — se as notas caem perto de notas musicais, ≤ 10 cents = perfeito, ≥ 40 = desafinado (peso 50%);
     firmeza   — se a voz fica estável nas notas sustentadas (peso 25%).
   Uso: PontuacaoKaraoke.ligar(idDoMicrofone) (num clique, pede o microfone; vazio = o padrão do computador) → a cada quadro passo(agora, contando)
        → resultado() no fim da música. */
window.PontuacaoKaraoke = (() => {
  "use strict";

  let ctx = null, analisador = null, buf = null, stream = null, dispositivo = "";
  let m;

  const limitar = (x) => Math.max(0, Math.min(1, x));
  const media = (a) => a.reduce((s, x) => s + x, 0) / a.length;

  function zerar() {
    const piso = m ? m.piso : 0.004;  // o ruído do ambiente continua valendo de uma música para outra
    m = { total: 0, cantando: 0, afSoma: 0, afN: 0, firmSoma: 0, firmDur: 0,
          seg: [], segDur: 0, ult: 0, piso, nivel: 0, voz: false };
  }
  zerar();

  // ---- nos apps do Mac e do Windows quem escuta o microfone é o próprio app (no Mac o WebKit só recebia
  // silêncio; no Windows o WebView2 dava NotReadableError): ele manda as amostras por
  // PontuacaoKaraoke.__amostras e a conta continua igual aqui.
  const canal = window.webkit?.messageHandlers?.karaoke || window.chrome?.webview;
  const nativo = !!(window.KARAOKE_NATIVO && canal);
  const nat = { buf: new Float32Array(2048), sr: 48000, espera: null, lista: null };
  const enviarNativo = (msg) => canal.postMessage(msg);
  async function ligarNativo(id) {
    await new Promise((ok, falha) => {
      nat.espera = { ok, falha };
      enviarNativo("mic:ligar:" + id);
      setTimeout(() => {
        if (nat.espera) { nat.espera = null; enviarNativo("mic:log:o app não respondeu ao ligar"); falha(Object.assign(new Error("o app não respondeu"), { name: "NotReadableError" })); }
      }, 8000);
    });
    nat.buf.fill(0);
    stream = { getTracks: () => [{ stop: () => enviarNativo("mic:desligar") }] };
    ctx = { get sampleRate() { return nat.sr; }, state: "running", resume: async () => {}, close: async () => {} };
    analisador = { getFloatTimeDomainData: (b) => b.set(nat.buf) };
    buf = new Float32Array(nat.buf.length);
  }
  function estadoNativo(r) {  // resposta do app ao "mic:ligar"
    const e = nat.espera;
    nat.espera = null;
    if (!e) return;
    if (r === "ok") e.ok();
    else enviarNativo("mic:log:falhou ao ligar: " + r), e.falha(Object.assign(new Error(r), { name: r === "negado" ? "NotAllowedError" : r === "nenhum" ? "NotFoundError" : "NotReadableError", motivo: r }));
  }
  function amostrasNativas(b64, sr) {  // Float32 do app, em base64: guarda as 2048 mais recentes
    nat.sr = sr;
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const novo = new Float32Array(u8.buffer), B = nat.buf, n = novo.length;
    if (n >= B.length) B.set(novo.subarray(n - B.length));
    else { B.copyWithin(0, n); B.set(novo, B.length - n); }
  }
  // Microfones para escolher: no app do Mac, a lista vem do próprio Mac ([{id, nome}]); no navegador, null.
  function listarMics() {
    if (!nativo) return Promise.resolve(null);
    return new Promise((ok) => {
      nat.lista = ok;
      enviarNativo("mic:lista");
      setTimeout(() => { if (nat.lista === ok) { nat.lista = null; ok([]); } }, 3000);
    });
  }
  function listaNativa(l) { const ok = nat.lista; nat.lista = null; if (ok) ok(Array.isArray(l) ? l : []); }

  // id = microfone escolhido no app ("" = o padrão do computador). Trocar de microfone religa.
  async function ligar(id = "") {
    if (stream && id === dispositivo) { if (ctx.state === "suspended") await ctx.resume(); return; }
    if (stream) desligar();
    if (nativo) { await ligarNativo(id); dispositivo = id; return; }
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    const pedir = (a) => navigator.mediaDevices.getUserMedia({ audio: id ? { ...a, deviceId: { exact: id } } : a });
    try {
      try {
        stream = await pedir(audio);
      } catch (e) {
        // NotReadableError: alguns microfones (no Windows, por exemplo) não abrem com o tratamento de
        // eco/ruído; tenta de novo pedindo o som puro
        if (e.name !== "NotReadableError") throw e;
        stream = await pedir({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
      }
    } catch (e) {
      // o microfone escolhido sumiu (desligado da USB): usa o padrão
      if (!id || (e.name !== "OverconstrainedError" && e.name !== "NotFoundError")) throw e;
      stream = await navigator.mediaDevices.getUserMedia({ audio });
      id = "";
    }
    dispositivo = id;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    analisador = ctx.createAnalyser();
    analisador.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(analisador);
    buf = new Float32Array(analisador.fftSize);
    if (ctx.state === "suspended") await ctx.resume();
  }

  function desligar() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close().catch(() => {});
    stream = ctx = analisador = buf = null;
    m.nivel = 0; m.voz = false;
  }

  // Tom da voz por NSDF (função de diferença quadrada normalizada, método de McLeod).
  function detectarTom(x, sr) {
    let e = 0;
    for (let i = 0; i < x.length; i++) e += x[i] * x[i];
    const rms = Math.sqrt(e / x.length);
    if (rms < 0.003) return { rms, freq: 0, clareza: 0 };
    const W = 1024;
    const minL = Math.floor(sr / 1100), maxL = Math.min(Math.floor(sr / 70), x.length - W - 1);
    const nsdf = new Float32Array(maxL + 2);
    let gmax = 0;
    for (let l = minL; l <= maxL + 1; l++) {
      let ac = 0, en = 0;
      for (let i = 0; i < W; i++) { const a = x[i], b = x[i + l]; ac += a * b; en += a * a + b * b; }
      nsdf[l] = en ? (2 * ac) / en : 0;
      if (l <= maxL && nsdf[l] > gmax) gmax = nsdf[l];
    }
    if (gmax < 0.5) return { rms, freq: 0, clareza: gmax };
    const corte = 0.88 * gmax;  // primeiro pico alto o bastante: evita errar a oitava
    for (let l = minL + 1; l <= maxL; l++) {
      if (nsdf[l] >= corte && nsdf[l] >= nsdf[l - 1] && nsdf[l] >= nsdf[l + 1]) {
        const a = nsdf[l - 1], b = nsdf[l], c = nsdf[l + 1];
        const den = a - 2 * b + c;
        const lag = l + (den ? (a - c) / (2 * den) : 0);
        return { rms, freq: sr / lag, clareza: b };
      }
    }
    return { rms, freq: 0, clareza: gmax };
  }

  function fecharSegmento() {
    if (m.segDur >= 0.35 && m.seg.length >= 5) {
      const mu = media(m.seg);
      const dp = Math.sqrt(media(m.seg.map((c) => (c - mu) ** 2)));
      m.firmSoma += limitar(1 - (dp - 6) / 34) * m.segDur;
      m.firmDur += m.segDur;
    }
    m.seg = []; m.segDur = 0;
  }

  // Chamado a cada quadro. contando = a música está tocando de verdade (não pausada, sem anúncio).
  function passo(agora, contando) {
    if (!analisador) return;
    if (agora - m.ult < 45) return;
    // até 0,6 s por leitura: com a janela coberta o player atualiza ~4 vezes por segundo (ou 1, se o
    // navegador segurar o relógio), e com teto menor a música "durava" menos que 15 s e ficava sem nota
    const dt = m.ult ? Math.min(0.6, (agora - m.ult) / 1000) : 0;
    m.ult = agora;
    analisador.getFloatTimeDomainData(buf);
    const r = detectarTom(buf, ctx.sampleRate);
    // Limiar com teto: com microfone longe (webcam) a caixa de som entra junto e, sem o teto, o "ruído
    // de fundo" virava a própria música com a voz, e nenhuma voz passava (limiar chegava a 0,2).
    const limiar = Math.max(0.01, Math.min(m.piso * 2.5, 0.03));
    // clareza 0,7: voz misturada com a música do karaokê fica menos "limpa" que voz sozinha
    const voz = r.rms > limiar && r.clareza > 0.7 && r.freq > 70 && r.freq < 1100;
    // o piso de ruído acompanha o ambiente (inclusive a música da caixa vazando no microfone)
    if (!voz) m.piso = m.piso * 0.98 + Math.min(r.rms, m.piso * 4) * 0.02;
    m.nivel = limitar(r.rms / 0.12);
    m.ultimo = { rms: +r.rms.toFixed(4), freq: Math.round(r.freq), clareza: +r.clareza.toFixed(2), limiar: +limiar.toFixed(4) };
    m.voz = voz;
    if (nativo && contando && agora - (m.ultLog || 0) > 3000) {  // diagnóstico (mic.log do app do Mac)
      m.ultLog = agora;
      enviarNativo(`mic:log:leitura ${JSON.stringify(m.ultimo)} voz=${voz} · até agora ${m.cantando.toFixed(0)} s de voz em ${m.total.toFixed(0)} s`);
    }

    if (!contando || !dt) { fecharSegmento(); return; }
    m.total += dt;
    if (!voz) { fecharSegmento(); return; }
    m.cantando += dt;
    const cents = 1200 * Math.log2(r.freq / 440);
    const desvio = Math.abs(cents - Math.round(cents / 100) * 100);
    m.afSoma += limitar(1 - (desvio - 10) / 30);
    m.afN++;
    if (m.seg.length && Math.abs(cents - media(m.seg)) > 70) fecharSegmento();  // mudou de nota
    m.seg.push(cents);
    m.segDur += dt;
  }

  function resultado() {
    fecharSegmento();
    if (nativo) enviarNativo(`mic:log:fim da música: contou ${m.total.toFixed(0)} s, com voz ${m.cantando.toFixed(0)} s, ` +
                             `ligado=${!!stream}, última leitura ${JSON.stringify(m.ultimo || null)}`);
    if (m.total < 15) return null;                       // tocou muito pouco: não vale nota
    if (m.cantando < 6) return { semVoz: true };
    const presenca = limitar(m.cantando / (m.total * 0.5));  // ~metade da música costuma ter canto
    const afinacao = m.afN ? m.afSoma / m.afN : 0;
    const firmeza = m.firmDur ? m.firmSoma / m.firmDur : afinacao;
    const bruto = 0.25 * presenca + 0.5 * afinacao + 0.25 * firmeza;
    return { nota: Math.round(100 * Math.pow(bruto, 0.85)), presenca, afinacao, firmeza };
  }

  return {
    ligar, desligar, zerar, passo, resultado, listarMics, nativo,
    __estado: estadoNativo, __amostras: amostrasNativas, __lista: listaNativa,
    get ligado() { return !!stream; },
    get nivel() { return m.nivel; },
    get voz() { return m.voz; },
    get diagnostico() { return m.ultimo; },  // última leitura (para conferir o microfone)
    _detectarTom: detectarTom,  // para testes
    _injetar(ler, sr) { analisador = { getFloatTimeDomainData: ler }; ctx = { sampleRate: sr }; buf = new Float32Array(2048); },
  };
})();
