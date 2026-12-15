/* Karaokê — página do celular: o convidado escolhe a música, escreve o nome e ela vai para a fila
   do computador (POST /api/pedido no servidor local; o player recebe o pedido na hora, por espera no servidor). */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const normalizar = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const escapar = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const guardar = (k, v) => { try { localStorage.setItem("karaoke-cel." + k, JSON.stringify(v)); } catch {} };
  const ler = (k, p) => { try { const v = localStorage.getItem("karaoke-cel." + k); return v == null ? p : JSON.parse(v); } catch { return p; } };

  // mesmo catálogo do player (mesmos ids)
  const BIB = window.BIBLIOTECA_KARAOKE || { musicas: [] };
  const chaveMusica = (a, t) => normalizar(`${a}|${t}`).replace(/\(.*?\)/g, "").replace(/[^a-z0-9|]/g, "");
  const convertidas = new Set(BIB.musicas.map((m) => chaveMusica(m.artista, m.titulo)));
  const MUSICAS = [
    ...BIB.musicas.map((m) => ({ id: m.id, titulo: m.titulo, artista: m.artista, genero: m.genero || "" })),
    ...((window.KARAOKE_YOUTUBE || {}).musicas || [])
      .filter((y) => y.video && !convertidas.has(chaveMusica(y.artista, y.titulo)))
      .map((y) => ({ id: "yt:" + y.video, titulo: y.titulo, artista: y.artista, genero: y.genero || "" })),
  ].sort((a, b) => (a.artista || "").localeCompare(b.artista || "", "pt") || (a.titulo || "").localeCompare(b.titulo || "", "pt"));
  MUSICAS.forEach((m) => { m.busca = normalizar(`${m.titulo} ${m.artista}`); });

  const iniciais = (m) => ((m.titulo || "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim() || "?")
    .split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  const matiz = (s) => { let h = 0; for (const c of normalizar(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

  let genero = "";
  let artista = "";  // filtro por cantor (nome normalizado)
  const artistasDe = (m) => String(m.artista || "").split(/\s*&\s*|\s+feat\.?\s+|\s+ft\.?\s+/i).map((x) => x.trim()).filter(Boolean);
  let meuNome = ler("nome", "");
  let enviados = ler("enviados", []);   // [{n, sessao}] pedidos meus ainda não confirmados pelo player
  let ultimaFila = null;

  // ------------------------------------------------------------ lista de músicas
  function renderGeneros() {
    const cont = new Map();
    MUSICAS.forEach((m) => m.genero && cont.set(m.genero, (cont.get(m.genero) || 0) + 1));
    const gs = [...cont.keys()].sort((a, b) => a.localeCompare(b, "pt"));
    $("#generos").hidden = gs.length < 2;
    $("#generos").innerHTML = [["", "Todas", MUSICAS.length], ...gs.map((g) => [g, g, cont.get(g)])]
      .map(([g, r]) => `<button class="genero" type="button" data-g="${escapar(g)}" aria-pressed="${g === genero}">${escapar(r)}</button>`).join("");
  }
  $("#generos").addEventListener("click", (e) => {
    const b = e.target.closest(".genero"); if (!b) return;
    genero = b.dataset.g; renderGeneros(); renderArtistas(); renderMusicas(); window.scrollTo(0, 0);
  });

  const elArtista = $("#filtro-artista");
  function renderArtistas() {
    const cont = new Map();
    for (const m of MUSICAS) {
      if (genero && m.genero !== genero) continue;
      for (const a of artistasDe(m)) { const k = normalizar(a), c = cont.get(k) || { nome: a, n: 0 }; c.n++; cont.set(k, c); }
    }
    if (artista && !cont.has(artista)) artista = "";
    const lista = [...cont.entries()].sort((a, b) => a[1].nome.localeCompare(b[1].nome, "pt"));
    elArtista.innerHTML = `<option value="">🎤 Cantor</option>` +
      lista.map(([k, c]) => `<option value="${escapar(k)}">${escapar(c.nome)} (${c.n})</option>`).join("");
    elArtista.value = artista;
    elArtista.classList.toggle("ativo", !!artista);
  }
  elArtista.addEventListener("change", () => {
    artista = elArtista.value;
    elArtista.classList.toggle("ativo", !!artista);
    renderMusicas(); window.scrollTo(0, 0);
  });

  function renderMusicas() {
    const termos = normalizar($("#busca").value).split(/\s+/).filter(Boolean);
    const lista = MUSICAS.filter((m) => (!genero || m.genero === genero) && termos.every((t) => m.busca.includes(t)) &&
      (!artista || artistasDe(m).some((a) => normalizar(a) === artista)));
    $("#musicas").innerHTML = lista.map((m) => `<li><button class="musica" type="button" data-id="${escapar(m.id)}">
        <span class="tile" style="background:hsl(${matiz(m.artista)} 45% 34%)" aria-hidden="true">${escapar(iniciais(m))}</span>
        <span class="txt"><b>${escapar(m.titulo)}</b><span class="art">${escapar(m.artista)}</span></span>
        <span class="mais" aria-hidden="true">+</span></button></li>`).join("");
    $("#nada").hidden = lista.length > 0;
    $("#contagem").textContent = `${MUSICAS.length} músicas`;
  }
  $("#busca").addEventListener("input", renderMusicas);
  $("#busca").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });

  // ------------------------------------------------------------ pedir
  const folha = $("#folha");
  let escolhida = null;
  $("#musicas").addEventListener("click", (e) => {
    const b = e.target.closest(".musica"); if (!b) return;
    escolhida = MUSICAS.find((m) => m.id === b.dataset.id);
    if (!escolhida) return;
    $("#f-titulo").textContent = escolhida.titulo;
    $("#f-artista").textContent = escolhida.artista;
    $("#f-nome").value = meuNome;
    $("#f-dueto").value = "";
    $("#f-erro").hidden = true;
    folha.showModal();
    if (!meuNome) $("#f-nome").focus();
  });
  $("#f-cancelar").addEventListener("click", () => folha.close());
  folha.addEventListener("click", (e) => { if (e.target === folha) folha.close(); });

  $("#form-pedido").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nome = $("#f-nome").value.replace(/\s+/g, " ").replace(/&/g, "e").trim();
    if (!nome) { $("#f-erro").hidden = false; $("#f-nome").focus(); return; }
    meuNome = nome; guardar("nome", nome);
    const dueto = $("#f-dueto").value.replace(/\s+/g, " ").replace(/&/g, "e").trim();
    const cantor = dueto ? `${nome} & ${dueto}` : nome;
    const btn = $("#f-enviar"); btn.disabled = true; btn.textContent = "Enviando…";
    try {
      const r = await fetch("api/pedido", { method: "POST", headers: { "Content-Type": "application/json" },
                                            body: JSON.stringify({ id: escolhida.id, cantor }) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.erro || "erro");
      enviados.push({ n: d.n, sessao: d.sessao, id: escolhida.id, cantor, quando: Date.now() });
      guardar("enviados", enviados.slice(-20));
      folha.close();
      aviso(`✓ “${escolhida.titulo}” está na fila!`);
      atualizarFila();
    } catch {
      aviso("Não consegui enviar. Confira se está no Wi-Fi da festa.", true);
    } finally {
      btn.disabled = false; btn.textContent = "+ Pôr na fila";
    }
  });

  let tAviso = 0;
  function aviso(txt, ruim) {
    const el = $("#aviso");
    el.textContent = txt; el.classList.toggle("ruim", !!ruim); el.classList.add("ver");
    clearTimeout(tAviso); tAviso = setTimeout(() => el.classList.remove("ver"), 3200);
  }

  // ------------------------------------------------------------ abas
  function aba(qual) {
    $("#aba-musicas").hidden = qual !== "musicas";
    $("#area-busca").hidden = qual !== "musicas";
    $("#aba-fila").hidden = qual !== "fila";
    $("#aba-reagir").hidden = qual !== "reagir";
    for (const t of ["musicas", "reagir", "fila"]) $("#tab-" + t).setAttribute("aria-pressed", qual === t);
    window.scrollTo(0, 0);
    if (qual !== "musicas") atualizarFila();
  }
  $("#tab-musicas").addEventListener("click", () => aba("musicas"));
  $("#tab-reagir").addEventListener("click", () => aba("reagir"));
  $("#tab-fila").addEventListener("click", () => aba("fila"));

  // ------------------------------------------------------------ reações (sobem na tela da TV)
  let tUltimaReacao = 0;
  $("#emojis").addEventListener("click", async (e) => {
    const b = e.target.closest(".emoji, .frase");
    if (!b || b.disabled) return;
    const agora = Date.now();
    if (agora - tUltimaReacao < 250) return;  // sem metralhadora
    tUltimaReacao = agora;
    const r = b.getBoundingClientRect(), voa = document.createElement("span");
    const frase = b.classList.contains("frase");
    voa.className = frase ? "voa txt" : "voa"; voa.textContent = frase ? b.textContent : b.dataset.e;
    voa.style.left = r.left + r.width / 2 - 17 + "px"; voa.style.top = r.top + "px";
    document.body.appendChild(voa);
    setTimeout(() => voa.remove(), 1000);
    if (navigator.vibrate) navigator.vibrate(15);
    try {
      const res = await fetch("api/evento", { method: "POST", headers: { "Content-Type": "application/json" },
                                              body: JSON.stringify({ tipo: "reacao", valor: b.dataset.e }) });
      if (!res.ok) throw 0;
    } catch {
      aviso("Não consegui mandar a reação. Confira se está no Wi-Fi da festa.", true);
    }
  });

  // ------------------------------------------------------------ mensagem livre (balão no telão)
  // Limites: 40 letras; 5 seguidas e depois 1 a cada 20 s (o servidor confere tudo de novo).
  const MSG_MAX = 40, MSG_SEGUIDAS = 5, MSG_INTERVALO = 20;
  const elMsg = $("#msg-texto"), elMsgBtn = $("#msg-enviar");
  let msgSaldo = MSG_SEGUIDAS, msgConta = Date.now(), msgLiberadaEm = 0, msgTimer = 0, alguemCantando = false;
  const letras = (t) => Array.from(t).length;
  function saldoAgora() {  // recarrega 1 a cada 20 s, até 5
    const agora = Date.now();
    msgSaldo = Math.min(MSG_SEGUIDAS, msgSaldo + (agora - msgConta) / (MSG_INTERVALO * 1000));
    msgConta = agora;
    return msgSaldo;
  }
  function renderMsg() {
    const saldo = saldoAgora();
    const falta = Math.max(Math.ceil((msgLiberadaEm - Date.now()) / 1000), saldo < 1 ? Math.ceil((1 - saldo) * MSG_INTERVALO) : 0);
    const n = Math.floor(saldo);
    $("#msg-saldo").textContent = n === 1 ? "resta 1 mensagem" : n > 1 ? `${n} mensagens` : "aguarde";
    elMsg.disabled = !alguemCantando;
    elMsgBtn.disabled = !alguemCantando || falta > 0 || !elMsg.value.trim();
    elMsgBtn.textContent = falta > 0 ? `${falta} s` : "Enviar";
    $("#msg-conta").textContent = `${letras(elMsg.value)}/${MSG_MAX}`;
    clearTimeout(msgTimer);
    if (falta > 0 || saldo < MSG_SEGUIDAS) msgTimer = setTimeout(renderMsg, 500);  // contagem e saldo voltando
  }
  elMsg.addEventListener("input", () => {
    if (letras(elMsg.value) > MSG_MAX) elMsg.value = Array.from(elMsg.value).slice(0, MSG_MAX).join("");
    renderMsg();
  });
  $("#form-msg").addEventListener("submit", async (e) => {
    e.preventDefault();
    const texto = elMsg.value.replace(/\s+/g, " ").trim();
    if (!texto || elMsgBtn.disabled) return;
    elMsgBtn.disabled = true;
    try {
      const res = await fetch("api/evento", { method: "POST", headers: { "Content-Type": "application/json" },
                                              body: JSON.stringify({ tipo: "mensagem", valor: texto }) });
      const d = await res.json().catch(() => ({}));
      if (res.status === 429) { msgSaldo = 0; msgConta = Date.now(); msgLiberadaEm = Date.now() + (d.espera || MSG_INTERVALO) * 1000; aviso(`Espere ${d.espera || MSG_INTERVALO} s para mandar outra.`, true); }
      else if (!res.ok) aviso(d.erro ? `Não foi: ${d.erro}.` : "Não consegui mandar a mensagem.", true);
      else {
        elMsg.value = "";
        saldoAgora(); msgSaldo = Math.max(0, msgSaldo - 1);
        aviso("Mensagem enviada para o telão! 💬");
        if (navigator.vibrate) navigator.vibrate(15);
      }
    } catch {
      aviso("Não consegui mandar a mensagem. Confira se está no Wi-Fi da festa.", true);
    }
    renderMsg();
  });

  // ------------------------------------------------------------ fila (o que o player publicou)
  // num dueto ("Ana & Bia") basta um dos nomes ser o meu
  const mesmoNome = (a) => !!meuNome && String(a || "").split(" & ")
    .some((x) => normalizar(x).trim() === normalizar(meuNome).trim());
  const porId = (id) => MUSICAS.find((m) => m.id === id) || { titulo: "?", artista: "" };

  // espera: o servidor segura a resposta até a fila mudar (até 20 s), então a fila aparece na hora
  let versaoFila = null;
  async function atualizarFila(espera) {
    try {
      const q = espera && versaoFila !== null ? `?versao=${versaoFila}&espera=1` : "";
      const r = await fetch("api/fila" + q, { cache: "no-store" });
      if (!r.ok) throw 0;
      const v = r.headers.get("X-Fila-Versao");
      const mudou = v === null || v !== versaoFila;
      versaoFila = v;
      ultimaFila = await r.json();
      $("#sem-conexao").hidden = true;
      if (espera && !mudou) return false;  // nada mudou (passaram os 20 s): não precisa redesenhar
    } catch {
      $("#sem-conexao").hidden = false;
      return false;
    }
    const f = ultimaFila || {};
    const fila = Array.isArray(f.fila) ? f.fila : [];
    // meus pedidos que o player ainda não pegou (ex.: computador ocupado) aparecem no fim, "enviando"
    if (f.sessao) enviados = enviados.filter((p) => p.sessao === f.sessao && (f.vistos || 0) < p.n && Date.now() - p.quando < 3 * 3600e3);
    guardar("enviados", enviados);
    const pendentes = enviados.map((p) => ({ cantor: p.cantor, titulo: porId(p.id).titulo, artista: porId(p.id).artista, enviando: true }));

    const ag = f.agora;
    $("#r-agora").classList.toggle("vazia", !ag);
    $("#r-agora").innerHTML = ag
      ? `<small>Cantando agora</small><b>${escapar(ag.cantor || "Sem nome")}</b><span>${escapar(ag.titulo)} — ${escapar(ag.artista)}</span>`
      : "<b>Ninguém cantando agora. Quando a próxima música começar, mande sua reação aqui!</b>";
    document.querySelectorAll(".emoji, .frase").forEach((b) => { b.disabled = !ag; });
    alguemCantando = !!ag; renderMsg();
    $("#dica-reagir").hidden = !ag;
    $("#agora").hidden = !ag;
    if (ag) $("#agora").innerHTML = `<small>Cantando agora</small><b>${escapar(ag.cantor || "Sem nome")}</b><span>${escapar(ag.titulo)} — ${escapar(ag.artista)}</span>`;

    const todos = [...fila, ...pendentes];
    $("#lista-fila").innerHTML = todos.map((x) => `<li class="${mesmoNome(x.cantor) ? "minha" : ""} ${x.enviando ? "enviando" : ""}">
        <span><span class="quem">${escapar(x.cantor || "Sem nome")}</span>
        <span class="oque">${escapar(x.titulo)} — ${escapar(x.artista)}${x.enviando ? " · enviando…" : ""}</span></span></li>`).join("");
    $("#fila-vazia").hidden = todos.length > 0;

    const minhaVez = todos.findIndex((x) => mesmoNome(x.cantor));
    const badge = $("#badge");
    badge.hidden = !todos.length;
    badge.textContent = todos.length;
    if (minhaVez === 0 && ag && !mesmoNome(ag.cantor)) badge.textContent = "você é o próximo!";
    return true;
  }

  async function lacoFila() {
    for (;;) {
      const t0 = Date.now();
      const mudou = await atualizarFila(true);
      // sem conexão ou servidor sem espera: tenta de novo em 4 s, como antes
      if (!mudou && Date.now() - t0 < 1000) await new Promise((ok) => setTimeout(ok, 4000));
    }
  }

  renderGeneros();
  renderArtistas();
  renderMusicas();
  lacoFila();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) atualizarFila(); });
})();
