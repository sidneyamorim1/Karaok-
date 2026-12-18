/* Karaokê — player.
   Funciona aberto direto do disco (file://) ou por um servidor local:
   os dados vêm de indice.js e de letra.js de cada música (carregados por <script>, não por fetch). */
(() => {
  "use strict";

  const BIB = window.BIBLIOTECA_KARAOKE || { musicas: [] };
  const $ = (s) => document.querySelector(s);
  const normalizar = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  // Músicas do YouTube (youtube.js, gerado por ferramentas/youtube_playlists.py).
  // Se a música também foi convertida, fica só a convertida (toca offline, com letra e tom).
  const chaveMusica = (artista, titulo) =>
    normalizar(`${artista}|${titulo}`).replace(/\(.*?\)/g, "").replace(/[^a-z0-9|]/g, "");
  const convertidas = new Set(BIB.musicas.map((m) => chaveMusica(m.artista, m.titulo)));
  const DO_YOUTUBE = ((window.KARAOKE_YOUTUBE || {}).musicas || [])
    .filter((y) => y.video && !convertidas.has(chaveMusica(y.artista, y.titulo)))
    .map((y) => ({ id: "yt:" + y.video, yt: y.video, titulo: y.titulo, artista: y.artista,
                   album: "", genero: y.genero || "", letra: "youtube", arquivos: {} }));
  const MUSICAS = [...BIB.musicas, ...DO_YOUTUBE].sort((a, b) =>
    (a.artista || "").localeCompare(b.artista || "", "pt") || (a.titulo || "").localeCompare(b.titulo || "", "pt"));

  // ------------------------------------------------------------ estado salvo
  const guardar = (k, v) => { try { localStorage.setItem("karaoke." + k, JSON.stringify(v)); } catch {} };
  const ler = (k, padrao) => { try { const v = localStorage.getItem("karaoke." + k); return v == null ? padrao : JSON.parse(v); } catch { return padrao; } };

  // Duas telas: index.html?tela=palco é a janela do telão (TV/projetor). Ela só mostra o palco
  // e a espera; a biblioteca e a fila ficam no notebook, que manda os comandos pelo localStorage.
  const TELAO = new URLSearchParams(location.search).get("tela") === "palco";
  if (TELAO) document.body.classList.add("modo-telao");

  let fila = ler("fila", []).filter((f) => MUSICAS.some((m) => m.id === f.id));
  let nomes = ler("nomes", []);
  let volPlay = ler("volPlay", 100);
  let generoAtual = ler("genero", "");
  let artistaAtual = ler("artista", "");  // filtro por cantor (nome normalizado; "" = todos)
  let ytBloqueados = new Set(ler("ytBloqueados", []));  // vídeos que o dono não deixa tocar fora do YouTube

  // ------------------------------------------------------------ utilidades
  const fmt = (t) => { t = Math.max(0, t || 0); return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`; };
  const caminho = (m, arq) => (arq ? `${m.pasta}/${arq}` : "");
  const porId = (id) => MUSICAS.find((m) => m.id === id);
  const escapar = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const iniciais = (m) => ((m.titulo || "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim() || "?")
    .split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  // dueto: "Ana & Bia" no campo cantor (o mesmo formato vem do celular)
  const pessoas = (cantor) => String(cantor || "").split(" & ").map((x) => x.trim()).filter(Boolean);
  const lembrarNomes = (cantor) => {
    for (const n of pessoas(cantor).reverse()) nomes = [n, ...nomes.filter((x) => x !== n)];
    nomes = nomes.slice(0, 30);
  };
  // cantores de uma música: "Ana Carolina & Seu Jorge" aparece no filtro das duas
  const artistasDe = (m) => String(m.artista || "").split(/\s*&\s*|\s+feat\.?\s+|\s+ft\.?\s+/i).map((x) => x.trim()).filter(Boolean);
  const SELO = { palavras: "Letra", linhas: "Letra", transcrita: "Letra", simples: "Texto", nenhuma: "", youtube: "" };
  // cor do quadradinho: sempre a mesma para o mesmo artista
  const matiz = (s) => { let h = 0; for (const c of normalizar(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  // capa: a da música convertida, ou a miniatura do vídeo do YouTube
  const capa = (m) => (m.yt ? `https://i.ytimg.com/vi/${encodeURIComponent(m.yt)}/mqdefault.jpg`
                            : m.arquivos.capa ? caminho(m, m.arquivos.capa) : "");

  // ============================================================ BIBLIOTECA
  const elLista = $("#lista"), elBusca = $("#busca"), elContagem = $("#contagem");
  const elGeneros = $("#generos");
  const OUTROS = "__outros__";

  function renderGeneros() {
    const contagem = new Map();
    MUSICAS.forEach((m) => { const g = m.genero || OUTROS; contagem.set(g, (contagem.get(g) || 0) + 1); });
    const nomes = [...contagem.keys()].filter((g) => g !== OUTROS).sort((a, b) => a.localeCompare(b, "pt"));
    if (!nomes.length) { elGeneros.hidden = true; generoAtual = ""; return; }
    if (contagem.has(OUTROS)) nomes.push(OUTROS);
    if (generoAtual && !contagem.has(generoAtual)) generoAtual = "";
    const botao = (g, rotulo, n) =>
      `<button class="genero" type="button" data-genero="${escapar(g)}" aria-pressed="${g === generoAtual}">${escapar(rotulo)}<small>${n}</small></button>`;
    elGeneros.innerHTML = botao("", "Todas", MUSICAS.length) +
      nomes.map((g) => botao(g, g === OUTROS ? "Outros" : g, contagem.get(g))).join("");
    elGeneros.hidden = false;
  }

  // ---- filtro por cantor: lista os cantores do gênero escolhido
  const elArtista = $("#filtro-artista");
  function renderArtistas() {
    const cont = new Map();
    for (const m of MUSICAS) {
      if (generoAtual && (m.genero || OUTROS) !== generoAtual) continue;
      for (const a of artistasDe(m)) {
        const k = normalizar(a), c = cont.get(k) || { nome: a, n: 0 };
        c.n++; cont.set(k, c);
      }
    }
    if (artistaAtual && !cont.has(artistaAtual)) { artistaAtual = ""; guardar("artista", ""); }
    const lista = [...cont.entries()].sort((a, b) => a[1].nome.localeCompare(b[1].nome, "pt"));
    elArtista.innerHTML = `<option value="">🎤 Todos os cantores (${lista.length})</option>` +
      lista.map(([k, c]) => `<option value="${escapar(k)}">${escapar(c.nome)} (${c.n})</option>`).join("");
    elArtista.value = artistaAtual;
    elArtista.classList.toggle("ativo", !!artistaAtual);
  }
  elArtista.addEventListener("change", () => {
    artistaAtual = elArtista.value;
    guardar("artista", artistaAtual);
    elArtista.classList.toggle("ativo", !!artistaAtual);
    renderLista();
    elLista.scrollTop = 0;
  });
  elGeneros.addEventListener("click", (e) => {
    const b = e.target.closest("[data-genero]");
    if (!b) return;
    generoAtual = b.dataset.genero;
    guardar("genero", generoAtual);
    renderGeneros();
    renderArtistas();
    renderLista();
  });

  function renderLista() {
    const q = normalizar(elBusca.value).trim();
    const termos = q.split(/\s+/).filter(Boolean);
    const achadas = MUSICAS.filter((m) => {
      if (generoAtual && (m.genero || OUTROS) !== generoAtual) return false;
      if (artistaAtual && !artistasDe(m).some((a) => normalizar(a) === artistaAtual)) return false;
      const alvo = normalizar(`${m.titulo} ${m.artista} ${m.album} ${m.genero || ""}`);
      return termos.every((t) => alvo.includes(t));
    });
    elContagem.textContent = q || generoAtual || artistaAtual ? `${achadas.length} de ${MUSICAS.length} músicas` : `${MUSICAS.length} músicas`;
    // quando a lista do YouTube foi atualizada pela última vez (o agendamento diário acrescenta músicas)
    const yt = window.KARAOKE_YOUTUBE || {};
    if (yt.atualizado_em) {
      const d = new Date(yt.atualizado_em);
      const quando = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) + " " +
                     d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      elContagem.innerHTML = `${escapar(elContagem.textContent)}<small>atualizada ${escapar(quando)}` +
        (yt.pendentes ? ` · faltam ${yt.pendentes}` : "") + `</small>`;
      elContagem.title = yt.pendentes
        ? `Entram mais músicas do YouTube todo dia (umas 100 por dia), com este Mac ligado. Faltam ${yt.pendentes}.`
        : "Todas as músicas do repertório já estão na lista.";
    }

    if (!MUSICAS.length) {
      elLista.innerHTML = `<div class="vazio"><strong>A biblioteca está vazia.</strong><br>
        Coloque músicas na pasta <code>entrada</code> e rode o conversor.<br>
        Músicas em conversão aparecem aqui quando terminam (recarregue a página).</div>`;
      return;
    }
    if (!achadas.length) {
      elLista.innerHTML = elBusca.value.trim()
        ? `<div class="vazio">Nenhuma música encontrada para “${escapar(elBusca.value)}”.</div>`
        : `<div class="vazio">Nenhuma música com esses filtros.</div>`;
      return;
    }
    elLista.innerHTML = achadas.map((m) => {
      const selo = m.yt && ytBloqueados.has(m.yt) ? "Abre no YouTube ↗" : SELO[m.letra] || "";
      return `
      <button class="cartao-musica" type="button" data-id="${escapar(m.id)}" style="--h:${matiz(m.artista || m.titulo)}">
        <span class="capa" aria-hidden="true">
          <span class="iniciais">${escapar(iniciais(m))}</span>
          ${!m.yt && m.arquivos.capa ? `<img src="${escapar(capa(m))}" alt="" loading="lazy" onerror="this.remove()">` : ""}
          <span class="tocar"><svg viewBox="0 0 24 24"><path class="cheio" d="M8 5v14l11-7z"/></svg></span>
        </span>
        <span class="textos">
          <span class="titulo">${escapar(m.titulo)}</span>
          <span class="artista">${escapar(m.artista)}</span>
        </span>
        ${selo ? `<span class="selo ${m.letra}">${escapar(selo)}</span>` : ""}
      </button>`;
    }).join("");
  }

  elBusca.addEventListener("input", renderLista);
  elLista.addEventListener("click", (e) => {
    const b = e.target.closest(".cartao-musica");
    if (b) abrirDialogo(porId(b.dataset.id));
  });

  // ------------------------------------------------------------ diálogo
  const dlg = $("#dlg-cantor");
  let musicaEscolhida = null;

  function abrirDialogo(m) {
    musicaEscolhida = m;
    $("#dlg-titulo").textContent = m.titulo;
    $("#dlg-artista").textContent = m.artista;
    $("#dlg-capa").src = capa(m);
    $("#dlg-nome").value = "";
    $("#dlg-dueto").value = "";
    $("#nomes-recentes").innerHTML = nomes.map((n) => `<option value="${escapar(n)}">`).join("");
    dlg.showModal();
    $("#dlg-nome").focus();
  }

  dlg.addEventListener("close", () => {
    const acao = dlg.returnValue;
    if (!musicaEscolhida || (acao !== "fila" && acao !== "agora")) return;
    const limpo = (sel) => $(sel).value.replace(/\s+/g, " ").replace(/&/g, "e").trim();
    const cantor = [limpo("#dlg-nome"), limpo("#dlg-dueto")].filter(Boolean).join(" & ");
    if (cantor) { lembrarNomes(cantor); guardar("nomes", nomes); }
    const item = { id: musicaEscolhida.id, cantor };
    if (acao === "agora") noTelao({ acao: "cantar", item });
    else { inserirNaFila(item); salvarFila(); }
    musicaEscolhida = null;
  });
  // Enter no campo de nome = "Cantar agora"
  for (const campo of ["#dlg-nome", "#dlg-dueto"]) {
    $(campo).addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); dlg.close("agora"); }
    });
  }

  // ------------------------------------------------------------ fila
  const elFila = $("#fila-lista");

  function salvarFila() { guardar("fila", fila); renderFila(); }

  // Fila justa: a 2ª música de alguém vai para depois de quem ainda não cantou nenhuma, e assim por diante
  // ("rodadas"). Num dueto conta para as duas pessoas. Sem nome vai para o fim.
  let filaJusta = ler("filaJusta", true);
  function inserirNaFila(item) {
    const chave = (c) => pessoas(c).map(normalizar);
    const minhas = chave(item.cantor);
    if (!filaJusta || !minhas.length) { fila.push(item); return; }
    const junta = (a, b) => a.some((x) => b.includes(x));
    const rodada = fila.map((f, i) => {
      const p = chave(f.cantor);
      return fila.slice(0, i).filter((g) => junta(chave(g.cantor), p)).length;
    });
    const minha = fila.filter((f) => junta(chave(f.cantor), minhas)).length;
    let ultimaMinha = -1;
    fila.forEach((f, i) => { if (junta(chave(f.cantor), minhas)) ultimaMinha = i; });
    const pos = rodada.findIndex((r, i) => i > ultimaMinha && r > minha);
    fila.splice(pos < 0 ? fila.length : pos, 0, item);
  }
  const btnFilaJusta = $("#btn-fila-justa");
  const mostrarFilaJusta = () => btnFilaJusta.setAttribute("aria-pressed", filaJusta);
  btnFilaJusta.addEventListener("click", () => {
    filaJusta = !filaJusta; guardar("filaJusta", filaJusta); mostrarFilaJusta();
    avisoCel(filaJusta ? "⚖ Fila justa: quem ainda não cantou passa na frente de quem já tem música na fila"
                       : "Fila por ordem de pedido");
  });
  mostrarFilaJusta();

  function renderFila() {
    elFila.innerHTML = fila.map((f, i) => {
      const m = porId(f.id);
      return `<li>
        <span><span class="quem">${escapar(f.cantor || "Sem nome")}${f.cel ? '<span class="cel" title="Pedido pelo celular">📱</span>' : ""}</span><span class="oque">${escapar(m.titulo)} — ${escapar(m.artista)}</span></span>
        <span class="acoes">
          <button type="button" data-acao="subir" data-i="${i}" aria-label="Subir" ${i === 0 ? "disabled" : ""}>↑</button>
          <button type="button" data-acao="remover" data-i="${i}" aria-label="Remover">✕</button>
        </span></li>`;
    }).join("");
    $("#fila-vazia").hidden = fila.length > 0;
    // com o telão ocupado, "Começar a fila" não pode cortar quem está cantando
    $("#btn-comecar-fila").disabled = !fila.length || (telaoLigado() && telao.estado !== "espera");
    publicarFila();
    if (TELAO) renderEspera();
  }

  elFila.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-acao]");
    if (!b) return;
    const i = +b.dataset.i;
    if (b.dataset.acao === "remover") fila.splice(i, 1);
    if (b.dataset.acao === "subir" && i > 0) [fila[i - 1], fila[i]] = [fila[i], fila[i - 1]];
    salvarFila();
  });
  $("#btn-limpar-fila").addEventListener("click", () => { fila = []; salvarFila(); });
  $("#btn-comecar-fila").addEventListener("click", () => noTelao({ acao: "comecar" }));

  function proximaDaFila() {
    const item = fila.shift();
    salvarFila();
    if (item) abrirPalco(item, true);
    else voltarBiblioteca();
  }

  // ============================================================ PALCO
  const telaBib = $("#tela-biblioteca"), telaPalco = $("#tela-palco");
  // o palco nunca rola (garantia extra para navegadores sem overflow: clip)
  telaPalco.addEventListener("scroll", () => { telaPalco.scrollTop = 0; telaPalco.scrollLeft = 0; });
  document.addEventListener("scroll", () => { if (telaPalco.classList.contains("ativa")) scrollTo(0, 0); });
  const aPlay = $("#audio-play");
  const elLetra = $("#letra"), elContReg = $("#contagem-regressiva");
  const elBarra = $("#barra"), btnPlay = $("#btn-play");
  const elCartao = $("#cartao");
  const btnPularIntro = $("#btn-pular-intro");

  let atual = null;          // { musica, cantor }
  let linhas = null;         // linhas preparadas (com palavras)
  let elLinhas = [];
  let trilho = null;
  let idxAtivo = -2;
  let offset = 0;
  let arrastandoBarra = false;
  const ANTECIPA = 1.0;  // segundos: a próxima frase vai para o centro antes de começar a ser cantada

  const telaEspera = $("#tela-espera");
  function mostrarTela(t) {
    if (TELAO && t === "bib") t = "espera";
    telaBib.classList.toggle("ativa", t === "bib");
    telaPalco.classList.toggle("ativa", t === "palco");
    telaEspera.classList.toggle("ativa", t === "espera");
    estadoTelao();
  }

  async function abrirPalco(item, daFila) {
    if (!TELAO) return noTelao({ acao: "cantar", item });  // só o telão toca
    const m = porId(item.id);
    if (!m) return;
    pararAudio();
    pararContagem();
    atual = { musica: m, cantor: item.cantor };
    publicarFila();
    mostrarTela("palco");

    $("#palco-titulo").textContent = m.titulo;
    $("#palco-artista").textContent = m.yt ? `${m.artista} · YouTube` : m.artista;
    $("#palco-cantor").innerHTML = item.cantor ? `Cantando: <b>${escapar(item.cantor)}</b>` : "";
    $("#fundo-capa").src = capa(m);
    $("#tempo-atual").textContent = "0:00";
    $("#tempo-total").textContent = "0:00";
    elBarra.value = 0;
    telaPalco.classList.toggle("modo-yt", !!m.yt);
    elYtArea.hidden = !m.yt;

    elLetra.innerHTML = "";
    if (m.yt) {
      montarLetra(null, m);
      elLetra.innerHTML = "";
      prepararYT(m.yt);
    } else {
      aPlay.src = caminho(m, m.arquivos.playback);
      aplicarVolumes();
      offset = ler("offset." + m.id, 0);
      mostrarOffset();
      const dados = await carregarLetra(m);
      if (atual?.musica !== m) return;  // trocou de música enquanto a letra carregava
      montarLetra(dados, m);
    }

    // cartão de abertura
    $("#cartao-rotulo").textContent = daFila ? "Próximo a cantar" : "Agora";
    $("#cartao-cantor").textContent = item.cantor || m.titulo;
    $("#cartao-musica").textContent = item.cantor ? `${m.titulo} — ${m.artista}` : m.artista;
    $("#cartao-btn").textContent = "▶ Começar";
    $("#cartao-dica").textContent = "Enter para começar";
    elCartao.hidden = false;
    // no telão já liberado: contagem regressiva e começa sozinha (da fila ou "Cantar agora")
    if (telaoAtivo) iniciarContagem(item, m, daFila);
    $("#cartao-btn").focus();
    estadoTelao();
  }

  // ---- contagem para a próxima música (só no cartão vindo da fila)
  const CONTAGEM_FILA = 10;  // segundos
  let contagemFim = 0, timerContagem = 0;
  const elAnel = $("#cartao-anel"), elAnelProg = $("#anel-progresso");
  function iniciarContagem(item, m, daFila) {
    elCartao.classList.add("contando");
    elAnel.hidden = false;
    $("#cartao-seguir").hidden = false;
    $("#cartao-rotulo").textContent = daFila ? "A próxima música começa em" : "A música começa em";
    $("#cartao-musica").textContent = `${m.titulo} — ${m.artista}`;
    $("#cartao-cantor").textContent = item.cantor || "Sem nome";
    $("#cartao-btn").textContent = "▶ Começar agora";
    $("#cartao-dica").textContent = "Começa sozinha · ⏯ ou Enter começa já · ⏹ no notebook cancela";
    contagemFim = performance.now() + CONTAGEM_FILA * 1000;
    const passo = () => {
      const falta = Math.max(0, (contagemFim - performance.now()) / 1000);
      $("#cartao-seg").textContent = Math.ceil(falta);
      elAnelProg.style.strokeDashoffset = (100 * (1 - falta / CONTAGEM_FILA)).toFixed(1);
      if (falta <= 0) comecar();
    };
    clearInterval(timerContagem);
    timerContagem = setInterval(passo, 200);
    passo();
  }
  function pararContagem() {
    clearInterval(timerContagem);
    timerContagem = 0;
    elCartao.classList.remove("contando");
    elAnel.hidden = true;
    $("#cartao-seguir").hidden = true;
  }

  function comecar() {
    pararContagem();
    elCartao.hidden = true;
    registrarHistorico();
    if (pontuacaoLigada) { P.zerar(); P.ligar(micEscolhido()).catch(() => {}); }  // o clique permite ligar o microfone
    tocar();
  }
  $("#cartao-btn").addEventListener("click", comecar);

  function voltarBiblioteca() {
    pararAudio();
    pararContagem();
    elCartao.hidden = true;
    fecharNota();
    P.zerar();
    if (!TELAO && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    atual = null;
    mostrarTela("bib");
    renderFila();
    if (!TELAO) elBusca.focus();
  }

  // ⏹ / Esc / Próxima durante a música: abaixa o som e escurece o palco aos poucos (~1,5 s) antes de
  // voltar ou seguir, em vez de cortar de uma vez.
  let saindo = false;
  function pararSuave() { sairSuave(voltarBiblioteca); }
  // pular a música: o mesmo efeito do Esc (som abaixa e a tela escurece), depois a nota ou a próxima
  function pularSuave() {
    sairSuave(() => encerrarComNota(proximaDaFila), true);
  }
  function sairSuave(depois, reacender) {
    if (saindo) return;
    if (!telaPalco.classList.contains("ativa") || !tocando()) return depois();
    saindo = true;
    const yt = ehYT() && ytPronto(), volIni = yt ? ytPlayer.getVolume() : aPlay.volume;
    const DUR = 1500, t0 = performance.now();
    const passo = () => {
      const k = Math.min(1, (performance.now() - t0) / DUR), v = volIni * (1 - k) * (1 - k);
      if (yt) ytPlayer.setVolume(v); else aPlay.volume = v;
      telaPalco.style.opacity = String(1 - k);
      if (k < 1) return requestAnimationFrame(passo);
      pausar();  // em silêncio antes de devolver o volume
      saindo = false;
      depois();
      if (yt) ytPlayer.setVolume(volIni); else aPlay.volume = volIni;
      if (reacender) {  // a nota ou a próxima música aparecem acendendo devagar
        telaPalco.style.transition = "opacity .6s";
        requestAnimationFrame(() => { telaPalco.style.opacity = ""; });
        setTimeout(() => { telaPalco.style.transition = ""; }, 700);
      } else telaPalco.style.opacity = "";
    };
    requestAnimationFrame(passo);
  }

  // ------------------------------------------------------------ letra
  function carregarLetra(m) {
    return new Promise((resolve) => {
      if (!m.arquivos.letra_js) return resolve(null);
      window.__LETRA_KARAOKE = null;
      const s = document.createElement("script");
      s.src = caminho(m, m.arquivos.letra_js) + "?v=" + encodeURIComponent(m.convertido_em || "");
      s.onload = () => { resolve(window.__LETRA_KARAOKE); s.remove(); };
      s.onerror = () => { resolve(null); s.remove(); };
      document.head.appendChild(s);
    });
  }

  // Para letras só com tempo por linha, distribui as palavras pela duração estimada do canto.
  function distribuirPalavras(l) {
    const ps = l.texto.split(/\s+/).filter(Boolean);
    const total = ps.reduce((a, p) => a + p.length + 1, 0);
    const dur = Math.min(Math.max(0.6, l.fim - l.inicio - 0.15), Math.max(1.2, l.texto.length * 0.11));
    let t = l.inicio;
    return ps.map((p) => {
      const d = (dur * (p.length + 1)) / total;
      const w = { t: p, i: t, f: t + d };
      t += d;
      return w;
    });
  }

  function montarLetra(d, m) {
    linhas = null; elLinhas = []; trilho = null; idxAtivo = -2;
    btnPularIntro.hidden = true;
    elContReg.classList.remove("visivel");

    if (d && d.linhas && d.linhas.length) {
      linhas = d.linhas.map((l) => ({ ...l, palavras: l.palavras && l.palavras.length ? l.palavras : distribuirPalavras(l) }));
      trilho = document.createElement("div");
      trilho.className = "letra-trilho";
      linhas.forEach((l) => {
        const p = document.createElement("p");
        p.className = "linha" + (l.estrofe ? " estrofe" : "");
        l.palavras.forEach((w) => {
          const s = document.createElement("span");
          s.className = "p";
          s.textContent = w.t;
          p.appendChild(s);
        });
        trilho.appendChild(p);
        elLinhas.push(p);
      });
      elLetra.appendChild(trilho);
      posicionar(-1);
      return;
    }
    if (d && d.texto) {
      elLetra.innerHTML = `<p class="letra-aviso">Letra não sincronizada — rolando automaticamente</p>
        <div class="letra-simples" id="letra-simples">${escapar(d.texto)}</div>`;
      return;
    }
    elLetra.innerHTML = `<div class="letra-nenhuma"><div>${escapar(m.titulo)}<small>Letra não encontrada</small></div></div>`;
  }

  function posicionar(i) {
    if (!trilho) return;
    const alvo = elLinhas[Math.max(0, i)];
    if (!alvo) return;
    const centro = alvo.offsetTop + alvo.offsetHeight / 2;
    trilho.style.transform = `translateY(${-centro}px)`;
  }

  function atualizarLetra(t) {
    if (!linhas) {
      const ls = document.getElementById("letra-simples");
      if (ls && aPlay.duration) {
        const prog = Math.min(1, Math.max(0, (t - 8) / (aPlay.duration - 20)));
        ls.scrollTop = prog * (ls.scrollHeight - ls.clientHeight);
      }
      return;
    }

    // linha ativa = última que já começou — contando um pouco antes (ANTECIPA), para dar tempo de ler
    // a frase antes de cantar; o preenchimento das palavras continua no tempo exato
    let i = -1;
    for (let k = 0; k < linhas.length; k++) { if (linhas[k].inicio - ANTECIPA <= t) i = k; else break; }

    if (i !== idxAtivo) {
      elLinhas.forEach((el, k) => {
        el.classList.toggle("ativa", k === i);
        el.classList.toggle("proxima", k === i + 1);
        el.classList.toggle("passada", k < i);
        if (k !== i) el.querySelectorAll(".p").forEach((s) => s.style.removeProperty("--p"));
      });
      // durante um intervalo longo, mostra já a próxima linha no centro
      posicionar(i);
      idxAtivo = i;
    }

    if (i >= 0) {
      const l = linhas[i];
      const spans = elLinhas[i].children;
      l.palavras.forEach((w, k) => {
        const p = t <= w.i ? 0 : t >= w.f ? 1 : (t - w.i) / Math.max(0.01, w.f - w.i);
        spans[k].style.setProperty("--p", p.toFixed(3));
      });
      // terminou de cantar a linha e o próximo verso demora? centraliza a próxima
      const prox = linhas[i + 1];
      if (prox && t > l.fim + 0.4 && prox.inicio - t > ANTECIPA) posicionar(i + 1);
    }

    // introdução longa: oferece pular até 3 s antes do primeiro verso
    btnPularIntro.hidden = !(linhas[0].inicio > 10 && t < linhas[0].inicio - 5);

    // contagem regressiva antes de entrar o canto (introdução ou intervalo) — pelo tempo real, sem antecipar
    let r = -1;
    for (let k = 0; k < linhas.length; k++) { if (linhas[k].inicio <= t) r = k; else break; }
    const prox = linhas[r + 1];
    const fimAnterior = r >= 0 ? linhas[r].fim : 0;
    const falta = prox ? prox.inicio - t : Infinity;
    const intervalo = prox ? prox.inicio - fimAnterior : 0;
    if (prox && intervalo >= 5 && falta <= 3.2 && falta > 0) {
      const n = Math.ceil(falta);
      elContReg.innerHTML = [3, 2, 1].map((k) => `<i class="${k > n ? "apagado" : ""}"></i>`).join("");
      elContReg.classList.add("visivel");
    } else if (prox && intervalo >= 8 && t > fimAnterior + 1.5 && falta > 3.2) {
      elContReg.innerHTML = `<span class="instrumental">♪ instrumental · ${Math.ceil(falta)}s</span>`;
      elContReg.classList.add("visivel");
    } else {
      elContReg.classList.remove("visivel");
    }
  }

  // ------------------------------------------------------------ YouTube
  // Vídeo via API oficial de incorporação (IFrame API). Precisa de internet; sem anúncios se o
  // navegador estiver logado numa conta YouTube Premium.
  const elYtArea = $("#yt-area"), elYtAviso = $("#yt-aviso");
  let ytPlayer = null, ytCarregando = null, ytQuerTocar = false, ytVideo = "";

  // Anúncio (quem não tem YouTube Premium): a API não avisa quando é anúncio, mas dá para perceber —
  // pediram para tocar e o tempo da música não anda. Aí o player tira a tampa e a tela escura de cima
  // do vídeo, para o anúncio aparecer e o botão "Pular anúncio" poder ser clicado.
  const ESPERA_ANUNCIO = 2500;  // ms sem a música andar
  let ytUltimoTempo = -1, ytTempoMudouEm = 0, ytEmAnuncio = false;
  function modoAnuncio(ligar) {
    if (ligar === ytEmAnuncio) return;
    ytEmAnuncio = ligar;
    elYtArea.classList.toggle("anuncio", ligar);
    if (!ligar) $("#tempo-atual").textContent = fmt(tempoAtual());
  }
  function vigiarAnuncio() {
    if (!ehYT() || !ytQuerTocar || !ytPronto() || !elYtAviso.hidden) { modoAnuncio(false); ytTempoMudouEm = 0; return; }
    const agora = performance.now(), t = ytPlayer.getCurrentTime();
    if (t !== ytUltimoTempo || !ytTempoMudouEm) {
      const andou = ytTempoMudouEm && t > ytUltimoTempo;
      ytUltimoTempo = t; ytTempoMudouEm = agora;
      if (andou && ytPlayer.getPlayerState() === YT.PlayerState.PLAYING) modoAnuncio(false);
      return;
    }
    if (agora - ytTempoMudouEm > ESPERA_ANUNCIO) modoAnuncio(true);
  }

  const ehYT = () => !!(atual && atual.musica.yt);
  // Nos últimos segundos o canal costuma pôr a "tela final" (sugestões de outros vídeos, botão
  // de inscrever) — em vídeo de karaokê é só a vinheta. O player abaixa o som e encerra a música.
  const FINAL_YT = 20;      // o YouTube deixa a tela final durar até 20 s
  const FADE_YT = 3;        // segundos abaixando o som
  let ytFinalDesde = 0;
  function finalYT(noFinal) {
    if (!noFinal) {
      if (ytFinalDesde) { ytFinalDesde = 0; elYtArea.classList.remove("final"); if (ytPronto()) ytPlayer.setVolume(volPlay); }
      return;
    }
    if (!tocando()) return;
    if (!ytFinalDesde) { ytFinalDesde = performance.now(); elYtArea.classList.add("final"); }
    const prog = (performance.now() - ytFinalDesde) / (FADE_YT * 1000);
    if (prog >= 1) { ytFinalDesde = 0; fimDaMusica(); return; }
    if (ytPronto()) ytPlayer.setVolume(Math.round(volPlay * (1 - prog)));
  }
  const ytPronto = () => ytPlayer && typeof ytPlayer.getPlayerState === "function";

  function carregarApiYT() {
    if (window.YT && window.YT.Player) return Promise.resolve();
    if (ytCarregando) return ytCarregando;
    ytCarregando = new Promise((resolve, reject) => {
      const antes = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (antes) antes(); resolve(); };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = () => { ytCarregando = null; s.remove(); reject(new Error("sem internet")); };
      document.head.appendChild(s);
    });
    return ytCarregando;
  }

  function avisoYT(texto, video) {
    elYtAviso.hidden = !texto;
    $("#yt-aviso-texto").textContent = texto || "";
    $("#yt-abrir").href = video ? `https://www.youtube.com/watch?v=${encodeURIComponent(video)}` : "#";
    $("#yt-abrir").hidden = !video;
    $("#yt-pular").hidden = !fila.length;
  }

  async function prepararYT(video) {
    ytVideo = video;
    ytQuerTocar = false;
    modoAnuncio(false); ytTempoMudouEm = 0; ytUltimoTempo = -1;
    ytFinalDesde = 0;
    elYtArea.classList.remove("final");
    elYtArea.classList.add("pausado");
    avisoYT("");
    if (location.protocol === "file:") {
      avisoYT("Para tocar músicas do YouTube aqui dentro, abra o Karaokê pelo atalho \u201cAbrir Karaokê\u201d " +
              "(aberto direto do arquivo, o YouTube não deixa). Ou abra este vídeo no YouTube:", video);
      return;
    }
    if (ytBloqueados.has(video)) {
      avisoYT("O dono deste vídeo não deixa ele tocar fora do YouTube. Abra direto no YouTube ou pule para a próxima.", video);
      return;
    }
    try {
      await carregarApiYT();
    } catch {
      avisoYT("Sem internet: as músicas do YouTube só tocam conectado. As convertidas funcionam normalmente.", "");
      return;
    }
    if (ytVideo !== video || !ehYT()) return;  // já saiu desta música
    if (ytPlayer) {
      if (ytPronto()) { ytPlayer.cueVideoById(video); ytPlayer.setVolume(volPlay); }
      return;
    }
    const vars = { controls: 0, rel: 0, playsinline: 1, fs: 0, iv_load_policy: 3, disablekb: 1 };
    if (location.protocol.startsWith("http")) vars.origin = location.origin;
    ytPlayer = new YT.Player("yt-player", {
      videoId: video, playerVars: vars,
      events: {
        onReady: () => {
          ytPlayer.setVolume(volPlay);
          if (ytVideo !== video) ytPlayer.cueVideoById(ytVideo);
          if (ytQuerTocar && ehYT()) ytPlayer.playVideo();
        },
        onStateChange: (e) => {
          document.body.dataset.ytEstado = e.data;  // ajuda a diagnosticar (-1 não iniciado, 0 fim, 1 tocando, 2 pausa, 3 carregando, 5 pronto)
          if (!ehYT()) return;
          // pausado, o YouTube mostra título, "Mais vídeos" e sugestões por cima: a tampa cobre tudo
          elYtArea.classList.toggle("pausado", e.data !== YT.PlayerState.PLAYING && e.data !== YT.PlayerState.BUFFERING);
          if (e.data === YT.PlayerState.PLAYING) { btnPlay.classList.add("tocando"); avisoYT(""); acordar(); }
          if (e.data === YT.PlayerState.PAUSED) { btnPlay.classList.remove("tocando"); acordar(); }
          if (e.data === YT.PlayerState.ENDED) { btnPlay.classList.remove("tocando"); fimDaMusica(); }
        },
        onError: (e) => {
          if (!ehYT()) return;
          if (e.data === 101 || e.data === 150) {
            ytBloqueados.add(ytVideo);
            guardar("ytBloqueados", [...ytBloqueados]);
          }
          const msg = e.data === 101 || e.data === 150
            ? "O dono deste vídeo não deixa ele tocar fora do YouTube."
            : e.data === 100 ? "Este vídeo foi removido ou ficou privado."
            : "O YouTube não deixou tocar este vídeo aqui.";
          avisoYT(msg + " Dá para abrir direto no YouTube ou pular para a próxima.", ytVideo);
        },
      },
    });
  }
  $("#yt-pular").addEventListener("click", () => proximaDaFila());
  $("#yt-tampa").addEventListener("click", () => alternar());

  // ------------------------------------------------------------ áudio (convertida ou YouTube)
  function aplicarVolumes() {
    aPlay.volume = volPlay / 100;
    if (ytPronto()) ytPlayer.setVolume(volPlay);
    $("#vol-play").value = volPlay;
  }
  function tocar() {
    if (ehYT()) {
      if (!elYtAviso.hidden) return;  // vídeo não pode tocar aqui: o aviso já mostra as opções
      ytQuerTocar = true;
      if (ytPronto()) ytPlayer.playVideo();
      return;
    }
    if (!aPlay.src) return;
    aPlay.play().catch(() => {});
  }
  function pausar() {
    ytQuerTocar = false;
    if (ytPronto()) ytPlayer.pauseVideo();
    aPlay.pause();
  }
  const tocando = () => (ehYT() ? ytPronto() && ytPlayer.getPlayerState() === YT.PlayerState.PLAYING : !aPlay.paused);
  const tempoAtual = () => (ehYT() ? (ytPronto() ? ytPlayer.getCurrentTime() : 0) : aPlay.currentTime);
  const duracao = () => (ehYT() ? (ytPronto() ? ytPlayer.getDuration() : 0) : aPlay.duration);
  function irPara(seg) {
    if (ehYT()) { if (ytPronto()) ytPlayer.seekTo(seg, true); }
    else aPlay.currentTime = seg;
  }
  function alternar() { if (!elCartao.hidden) return comecar(); tocando() ? pausar() : tocar(); }
  function pararAudio() {
    pausar();
    if (ytPronto()) ytPlayer.stopVideo();
    ytVideo = "";
    avisoYT("");
    aPlay.removeAttribute("src"); aPlay.load();
    btnPlay.classList.remove("tocando");
  }
  const seguir = () => { if (fila.length) proximaDaFila(); else voltarBiblioteca(); };
  function fimDaMusica() { encerrarComNota(seguir); }
  function pularIntro() {
    if (!linhas || btnPularIntro.hidden) return;
    aPlay.currentTime = Math.max(0, linhas[0].inicio + offset - 3);
    if (aPlay.paused) tocar();
  }
  btnPularIntro.addEventListener("click", pularIntro);

  function pular(seg) {
    const d = duracao();
    if (!d) return;
    irPara(Math.min(d - 0.1, Math.max(0, tempoAtual() + seg)));
  }

  aPlay.addEventListener("play", () => btnPlay.classList.add("tocando"));
  aPlay.addEventListener("pause", () => btnPlay.classList.remove("tocando"));
  aPlay.addEventListener("loadedmetadata", () => { $("#tempo-total").textContent = fmt(aPlay.duration); });
  aPlay.addEventListener("ended", fimDaMusica);

  btnPlay.addEventListener("click", alternar);
  $("#btn-proxima").addEventListener("click", pularSuave);
  $("#btn-voltar").addEventListener("click", voltarBiblioteca);

  elBarra.addEventListener("input", () => {
    arrastandoBarra = true;
    if (duracao()) $("#tempo-atual").textContent = fmt((elBarra.value / 1000) * duracao());
  });
  elBarra.addEventListener("change", () => {
    if (duracao()) irPara((elBarra.value / 1000) * duracao());
    arrastandoBarra = false;
  });

  $("#vol-play").addEventListener("input", (e) => { volPlay = +e.target.value; guardar("volPlay", volPlay); aplicarVolumes(); });

  function ajustarOffset(d) {
    offset = Math.round((offset + d) * 10) / 10;
    if (atual) guardar("offset." + atual.musica.id, offset);
    mostrarOffset();
  }
  function mostrarOffset() { $("#offset").textContent = (offset > 0 ? "+" : "") + offset.toFixed(1).replace(".", ",") + "s"; }
  $("#btn-letra-menos").addEventListener("click", () => ajustarOffset(-0.1));
  $("#btn-letra-mais").addEventListener("click", () => ajustarOffset(0.1));

  // No app do Mac, a tela cheia é a da janela (pedida ao app): a do WebKit encolhia os efeitos e travava o app.
  const appMac = window.webkit?.messageHandlers?.karaoke;
  function telaCheia() {
    if (appMac) { appMac.postMessage("telacheia"); return; }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  }
  $("#btn-tela-cheia").addEventListener("click", telaCheia);

  // ------------------------------------------------------------ laço de animação
  // Quando a janela do telão fica coberta por outra ou minimizada, o navegador (e o WebView do app)
  // para de chamar o requestAnimationFrame — o som continua, mas a barra congelava e a pontuação
  // parava de contar (no fim, sem nota). Um relógio de reserva segue atualizando nesses casos.
  // E um erro num quadro não pode mais matar o laço para sempre.
  let ultimoQuadro = 0, ultimoErroQuadro = 0;
  function quadro() {
    requestAnimationFrame(quadro);
    ultimoQuadro = performance.now();
    rodarQuadro();
  }
  function rodarQuadro() {
    try {
      atualizarPalco();
    } catch (e) {
      const agora = performance.now();
      if (agora - ultimoErroQuadro < 10000) return;  // registra no máximo um a cada 10 s
      ultimoErroQuadro = agora;
      console.error("quadro:", e);
      const nativo = window.webkit?.messageHandlers?.karaoke || window.chrome?.webview;
      if (window.KARAOKE_NATIVO && nativo) nativo.postMessage("mic:log:erro no quadro: " + (e && e.stack || e));
    }
  }
  setInterval(() => { if (performance.now() - ultimoQuadro > 400) rodarQuadro(); }, 250);
  function atualizarPalco() {
    if (atual) {
      // positivo = letra aparece depois (atrasa)
      if (!ehYT()) atualizarLetra(aPlay.currentTime - offset);
      const d = duracao(), agora = tempoAtual();
      if (ehYT()) { vigiarAnuncio(); if (!ytEmAnuncio) finalYT(d > 40 && d - agora <= FINAL_YT); }
      if (!arrastandoBarra && d) {
        elBarra.value = Math.round((agora / d) * 1000);
        $("#tempo-atual").textContent = fmt(agora);
        if (ehYT()) $("#tempo-total").textContent = fmt(d);
      }
      if (ytEmAnuncio) $("#tempo-atual").textContent = "anúncio";
      if (pontuacaoLigada && P.ligado) {
        P.passo(performance.now(), elCartao.hidden && elNota.hidden && tocando() && !ytEmAnuncio);
        elMic.style.setProperty("--nivel", P.nivel.toFixed(2));
        elMic.classList.toggle("voz", P.voz);
      }
    }
  }
  requestAnimationFrame(quadro);

  // esconde controles depois de 3 s sem mexer o mouse (só tocando)
  let timerOcioso;
  function acordar() {
    telaPalco.classList.remove("ocioso");
    clearTimeout(timerOcioso);
    timerOcioso = setTimeout(() => { if (tocando()) telaPalco.classList.add("ocioso"); }, 3000);
  }
  telaPalco.addEventListener("mousemove", acordar);
  aPlay.addEventListener("pause", acordar);
  aPlay.addEventListener("play", acordar);

  // ------------------------------------------------------------ pontuação
  const P = window.PontuacaoKaraoke;
  const elNota = $("#nota"), elMic = $("#mic"), btnPontuacao = $("#btn-pontuacao");
  let pontuacaoLigada = ler("pontuacao", true);
  let depoisDaNota = null, timerNota = 0, animNota = 0;
  const NOITE = 12 * 3600 * 1000;  // o "ranking da noite" vale as últimas 12 horas

  // App do Windows (janela própria, WebView2): ele mesmo libera o microfone, sem perguntar; quem pode
  // bloquear é a privacidade do Windows.
  const appWin = !!window.KARAOKE_NATIVO && !appMac;
  const AVISO_MIC_WINDOWS = "O Windows bloqueou o microfone: abra Configurações › Privacidade › Microfone e ligue " +
    "\u201cPermitir que aplicativos acessem o microfone\u201d e \u201cPermitir que aplicativos da área de trabalho acessem o microfone\u201d. " +
    "Depois feche e abra o Karaokê.";
  function mostrarBotaoPontuacao() {
    btnPontuacao.setAttribute("aria-pressed", pontuacaoLigada);
    btnPontuacao.querySelector("b").textContent = pontuacaoLigada ? "ligada" : "desligada";
    elMic.hidden = !pontuacaoLigada;
    $("#escolha-mic").hidden = !pontuacaoLigada || TELAO;
  }

  // ---- escolha do microfone (fica guardada: id e nome, porque o id pode mudar quando o aparelho é religado)
  const selMic = $("#sel-mic");
  let mics = [];
  function micEscolhido() {
    const g = ler("microfone", null);
    if (!g) return "";
    const m = mics.find((d) => d.deviceId === g.id) || mics.find((d) => g.nome && d.label === g.nome);
    return m ? m.deviceId : g.id || "";
  }
  async function preencherMics() {
    if (P.nativo) {  // app do Mac/Windows: a lista vem do próprio sistema
      mics = (await P.listarMics()).map((d) => ({ deviceId: d.id, label: d.nome }));
    } else {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      // "default"/"communications" são apelidos do Chrome para o padrão: já existe a opção do padrão
      mics = (await navigator.mediaDevices.enumerateDevices())
        .filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications");
    } catch { return; }
    }
    const atualId = micEscolhido();
    selMic.innerHTML = '<option value="">Microfone padrão do computador</option>' +
      mics.map((d, i) => `<option value="${escapar(d.deviceId)}">${escapar(d.label || `Microfone ${i + 1}`)}</option>`).join("");
    selMic.value = mics.some((d) => d.deviceId === atualId) ? atualId : "";
  }
  selMic.addEventListener("change", async () => {
    const d = mics.find((x) => x.deviceId === selMic.value);
    guardar("microfone", d ? { id: d.deviceId, nome: d.label } : null);
    if (pontuacaoLigada && !TELAO) testarMic();  // mostra a barrinha (e já troca, se estiver escutando)
    else if (P.ligado) await P.ligar(micEscolhido()).catch(() => {});  // já escutando: troca na hora
  });

  // ---- medidor do microfone: com a pontuação ligada, uma barrinha na tela 1 (notebook) mostra o tempo
  // todo o som que chega. No app do Mac/Windows o som vai para as duas janelas, então medir aqui não
  // atrapalha o telão.
  const elMicTeste = $("#mic-teste"), elMicTesteTxt = $("#mic-teste-txt");
  let testeN = 0, testeAte = 0, testeAbriu = false, testeOuviu = false, testeLaco = 0;
  let testeNivel = 0, testeUltimo = 0, testeVozAte = 0, testeLog = 0;
  const appNativo = window.KARAOKE_NATIVO && (window.webkit?.messageHandlers?.karaoke || window.chrome?.webview);
  async function testarMic() {
    if (TELAO || !pontuacaoLigada) return;
    const n = ++testeN;
    cancelAnimationFrame(testeLaco);
    testeOuviu = false;
    elMicTeste.hidden = false;
    elMicTeste.classList.remove("ouviu", "falhou", "voz");
    elMicTeste.style.setProperty("--nivel", 0);
    testeNivel = 0; testeUltimo = 0; testeVozAte = 0;
    elMicTesteTxt.textContent = "abrindo…";
    if (!P.ligado) testeAbriu = true;
    let ok = true;
    try { await P.ligar(micEscolhido()); } catch { ok = false; }
    if (n !== testeN) return;  // escolheu outro no meio
    if (!ok) {
      elMicTeste.classList.add("falhou");
      elMicTesteTxt.textContent = "não consegui abrir este microfone";
      testeAte = performance.now() + 8000;
    } else {
      elMicTesteTxt.textContent = "fale ou cante…";
      testeAte = Infinity;  // fica sempre na tela 1 enquanto a pontuação estiver ligada
    }
    const testeInicio = performance.now();
    const passo = () => {
      if (n !== testeN) return;
      const agora = performance.now();
      if (agora > testeAte || !pontuacaoLigada) return fimTesteMic();
      if (P.ligado) {
        P.passo(agora, false);
        // como um medidor de áudio: em decibéis (-55 dB = vazio, -10 dB = cheio), sobe na hora e desce devagar
        const rms = P.diagnostico ? P.diagnostico.rms : 0;
        const alvo = rms > 0 ? Math.max(0, Math.min(1, (20 * Math.log10(rms) + 55) / 45)) : 0;
        const dt = testeUltimo ? Math.min(0.1, (agora - testeUltimo) / 1000) : 0;
        testeUltimo = agora;
        testeNivel = alvo > testeNivel ? alvo : Math.max(alvo, testeNivel - dt * 0.8);
        elMicTeste.style.setProperty("--nivel", testeNivel.toFixed(3));
        if (P.voz) testeVozAte = agora + 400;  // o verde fica um pouco, sem piscar a cada sílaba
        elMicTeste.classList.toggle("voz", agora < testeVozAte);
        if (appNativo && agora - testeLog > 2000 && agora - testeInicio < 20000) {  // diagnóstico no mic.log do app (só no começo)
          testeLog = agora;
          appNativo.postMessage(`mic:log:teste da barrinha ${JSON.stringify(P.diagnostico)} voz=${P.voz}`);
        }
        if (P.voz && !testeOuviu) {
          testeOuviu = true;
          elMicTeste.classList.add("ouviu");
          elMicTesteTxt.textContent = "ouvindo ✓";
        }
      }
      testeLaco = requestAnimationFrame(passo);
    };
    testeLaco = requestAnimationFrame(passo);
  }
  function fimTesteMic() {
    testeN++;
    cancelAnimationFrame(testeLaco);
    elMicTeste.hidden = true;
    // o teste abriu o microfone só para mostrar a barra: fecha (quem escuta na música é o telão)
    if (testeAbriu) P.desligar();
    testeAbriu = false;
  }
  elMicTeste.addEventListener("click", testarMic);
  navigator.mediaDevices?.addEventListener?.("devicechange", preencherMics);
  preencherMics();
  // ao abrir com a pontuação já ligada, a barrinha já aparece
  if (pontuacaoLigada && !TELAO) setTimeout(testarMic, 1500);
  btnPontuacao.addEventListener("click", async () => {
    if (pontuacaoLigada) {
      pontuacaoLigada = false; fimTesteMic(); P.desligar();
    } else {
      try {
        await P.ligar(micEscolhido());
        pontuacaoLigada = true;
        if (telaoLigado()) P.desligar();  // quem ouve o microfone é a janela do telão
        testarMic();  // mostra a barrinha do teste
      } catch (e) {
        alert("Não consegui usar o microfone.\n\n" +
          (e && e.name === "NotAllowedError"
            ? (appMac ? "O Mac bloqueou: abra Ajustes do Sistema › Privacidade e Segurança › Microfone, ligue o Karaokê e abra o programa de novo."
               : appWin ? AVISO_MIC_WINDOWS
                      : "O navegador bloqueou: clique no cadeado ao lado do endereço e permita o microfone.")
            : e && e.name === "NotFoundError" ? "Nenhum microfone encontrado neste computador."
            : e && e.motivo === "bloqueado"   // app do Windows: há microfone, mas nenhum abriu
              ? "O microfone existe, mas foi bloqueado. Quase sempre é o antivírus (Kaspersky, ESET, Norton, Avast…) " +
                "protegendo o microfone de programas que ele não conhece.\n\n" +
                "Abra o antivírus e coloque o Karaokê como “Confiável” (no Kaspersky: Configurações › " +
                "Prevenção de intrusão de host › Gerenciar aplicativos › Karaoke › Confiável). " +
                "Depois feche e abra o Karaokê."
            : e && e.name === "NotReadableError"
              ? (appWin ? "O Windows não deixou abrir o microfone. Confira:\n" +
                  "1. Configurações › Privacidade › Microfone: ligue \u201cPermitir que aplicativos acessem o microfone\u201d e \u201cPermitir que aplicativos da área de trabalho acessem o microfone\u201d.\n" +
                  "2. Feche outros programas que usam o microfone ou a câmera (Zoom, Teams, Câmera, WhatsApp).\n" +
                  "3. Escolha outro microfone na lista ao lado do botão de pontuação.\n" +
                  "Depois feche e abra o Karaokê."
                : "O microfone está ocupado por outro programa (Zoom, Teams, câmera…). Feche o outro programa e tente de novo.")
            : "Abra o Karaokê pelo atalho \u201cAbrir Karaokê\u201d e tente de novo.") +
          (e && e.name ? `\n\n(código: ${e.name})` : ""));
      }
    }
    guardar("pontuacao", pontuacaoLigada);
    mostrarBotaoPontuacao();
  });

  const lerRanking = () => ler("ranking", []).filter((r) => Date.now() - r.em < NOITE).sort((a, b) => b.nota - a.nota);
  const linhaRanking = (r, i, destaque) =>
    `<li class="${destaque ? "eu" : ""}"><span class="pos">${i + 1}º</span><span class="quem">${escapar(r.cantor)}<small>${escapar(r.titulo)}</small></span><b>${r.nota}</b></li>`;

  // Fim de uma música: com a pontuação ligada mostra a nota antes de seguir.
  function encerrarComNota(depois) {
    // nota já na tela (o YouTube avisa o fim mais de uma vez, ou pediram "próxima"): só segue em frente
    if (!elNota.hidden) return continuarNota();
    const r = pontuacaoLigada && atual ? P.resultado() : null;
    P.zerar();
    if (!r) return depois();
    pausar();
    depoisDaNota = depois;
    const cantor = atual.cantor || "Sem nome";
    const pct = (x) => Math.round(x * 100) + "%";
    elNota.classList.toggle("sem-voz", !!r.semVoz);
    $("#nota-reacoes").hidden = !reacoesMusica && !zoeirasMusica;
    $("#nota-reacoes").textContent = [
      reacoesMusica ? `💖 ${reacoesMusica} ${reacoesMusica === 1 ? "aplauso" : "aplausos"}` : "",
      zoeirasMusica ? `🍅 ${zoeirasMusica} ${zoeirasMusica === 1 ? "zoeira" : "zoeiras"}` : "",
    ].filter(Boolean).join(" · ") + " da plateia";
    if (r.semVoz) {
      $("#nota-cantor").textContent = cantor;
      $("#nota-numero").textContent = "🎤";
      $("#nota-frase").textContent = "Não ouvi ninguém cantando. Confira se o microfone está perto da boca e ligado.";
      $("#nota-ranking").innerHTML = "";
    } else {
      const em = Date.now();
      const todos = ler("ranking", []).filter((x) => em - x.em < NOITE);
      todos.push({ cantor, titulo: atual.musica.titulo, artista: atual.musica.artista, nota: r.nota, em });
      guardar("ranking", todos.slice(-300));
      const rk = lerRanking();
      const pos = rk.findIndex((x) => x.em === em);
      $("#nota-cantor").textContent = `${cantor} · ${atual.musica.titulo}`;
      $("#nota-frase").textContent = r.nota >= 90 ? "Arrasou! 🔥" : r.nota >= 80 ? "Mandou muito bem! 👏"
        : r.nota >= 70 ? "Muito bom! 🎶" : r.nota >= 55 ? "Bom! Dá pra brilhar mais ✨" : "Bora treinar mais uma? 😄";
      $("#np-presenca").textContent = pct(r.presenca);
      $("#np-afinacao").textContent = pct(r.afinacao);
      $("#np-firmeza").textContent = pct(r.firmeza);
      $("#nota-ranking").innerHTML = rk.slice(0, 5).map((x, i) => linhaRanking(x, i, x.em === em)).join("") +
        (pos >= 5 ? linhaRanking(rk[pos], pos, true) : "");
      // número subindo até a nota
      const t0 = performance.now();
      cancelAnimationFrame(animNota);
      const subir = (t) => {
        const k = Math.min(1, (t - t0) / 1600);
        $("#nota-numero").textContent = Math.round(r.nota * (1 - (1 - k) ** 3));
        if (k < 1) animNota = requestAnimationFrame(subir);
      };
      animNota = requestAnimationFrame(subir);
    }
    elNota.hidden = false;
    $("#nota-btn").focus();
    // segue sozinha: com fila em 12 s, sem fila em 25 s. Conferido a cada 250 ms pelo relógio
    // (um setTimeout só podia ficar parado com a janela do telão coberta, e a tela travava na nota)
    notaFim = Date.now() + (fila.length ? NOTA_COM_FILA : NOTA_SEM_FILA) * 1000;
    clearInterval(timerNota);
    timerNota = setInterval(relogioNota, 250);
    relogioNota();
  }
  const NOTA_COM_FILA = 12, NOTA_SEM_FILA = 25;  // segundos
  let notaFim = 0;
  function relogioNota() {
    if (elNota.hidden) return clearInterval(timerNota);
    const falta = Math.ceil((notaFim - Date.now()) / 1000);
    if (falta <= 0) return continuarNota();
    $("#nota-btn").textContent = (fila.length ? "Próximo ⏎ " : "Continuar ⏎ ") + `(${falta})`;
  }
  function fecharNota() {
    elNota.hidden = true;
    clearInterval(timerNota);
    cancelAnimationFrame(animNota);
    depoisDaNota = null;
  }
  function continuarNota() {
    const depois = depoisDaNota;
    fecharNota();
    if (depois) depois();
  }
  $("#nota-btn").addEventListener("click", continuarNota);

  const dlgRanking = $("#dlg-ranking");
  function renderRanking() {
    const rk = lerRanking();
    $("#ranking-lista").innerHTML = rk.map((x, i) => linhaRanking(x, i, false)).join("");
    $("#ranking-vazio").hidden = rk.length > 0;
  }
  $("#btn-ranking").addEventListener("click", () => { renderRanking(); dlgRanking.showModal(); });
  $("#btn-zerar-ranking").addEventListener("click", () => {
    if (confirm("Zerar o ranking da noite?")) { guardar("ranking", []); renderRanking(); }
  });
  mostrarBotaoPontuacao();
  // com a pontuação ligada, pede o microfone já ao abrir (e solta logo: quem ouve é a janela que toca a música)
  // (no app do Mac quem pede é o próprio app, ao abrir)
  if (pontuacaoLigada && !TELAO && !P.nativo && navigator.mediaDevices?.getUserMedia) {
    navigator.mediaDevices.getUserMedia({ audio: true })
      .then((s) => { s.getTracks().forEach((t) => t.stop()); preencherMics(); })  // com a permissão, aparecem os nomes
      .catch((e) => {  // no app do Windows não há pergunta: avisa já ao abrir se o Windows bloqueou
        if (appWin && e && e.name === "NotAllowedError") alert("A pontuação precisa do microfone.\n\n" + AVISO_MIC_WINDOWS);
      });
  }

  // ------------------------------------------------------------ resumo da noite
  // Cada música que começa entra no histórico (últimas 12 h, como o ranking).
  const elResumo = $("#resumo");
  const daNoite = (lista) => lista.filter((x) => Date.now() - x.em < NOITE);
  function registrarHistorico() {
    reacoesMusica = 0; zoeirasMusica = 0;
    if (!atual) return;
    const h = daNoite(ler("historico", []));
    histEm = Date.now();
    h.push({ cantor: atual.cantor || "", id: atual.musica.id, titulo: atual.musica.titulo, artista: atual.musica.artista, em: histEm, reacoes: 0, zoeiras: 0 });
    guardar("historico", h.slice(-500));
  }

  // ------------------------------------------------------------ reações da plateia (pelo celular)
  // O notebook busca no servidor e manda para o telão, que solta os emojis subindo pela tela.
  const elReacoes = $("#reacoes");
  let reacoesMusica = 0, zoeirasMusica = 0, histEm = 0, tSalvarReacoes = 0;
  const APLAUSOS = new Set(["👏", "😍", "🔥", "🤩", "f:arrasou", "f:quevoz", "f:amei", "f:bis", "f:idolo", "f:patrao", "f:freddie"]);  // o resto é zueira (tomate, vaia, palhaço…)
  const FRASES = { "f:arrasou": "🔥 Arrasou!", "f:quevoz": "🎶 Que voz!", "f:amei": "😍 Amei!", "f:bis": "🔁 Bis!", "f:idolo": "🙌 Meu ídolo!", "f:patrao": "👑 Esse é meu patrão!", "f:freddie": "🎸 Vai meu Freddie Mercury!", "f:saidai": "🚪 Sai daí!", "f:microfone": "🎤 Alguém tira o microfone dessa pessoa!", "f:franguinho": "🐔 Sai franguinho!", "f:porco": "🐷 Parece um porco parindo!" };
  // frase pronta: corre numa barra no rodapé do telão (da direita para a esquerda), uma atrás da outra.
  // A barra só aparece enquanto tem frase passando; até 15 esperando a vez.
  const frasesEspera = [];
  let elFaixa = null, faixaLivreEm = 0, tFaixa = 0, tSumirFaixa = 0;
  function balao(id) {
    if (frasesEspera.length < 15) frasesEspera.push(id);
    soltarFrases();
  }
  function soltarFrases() {
    if (!elFaixa) {
      elFaixa = document.createElement("div");
      elFaixa.className = "faixa-frases";
      elReacoes.appendChild(elFaixa);
    }
    clearTimeout(tFaixa);
    if (!frasesEspera.length) return;
    const agora = performance.now();
    if (agora < faixaLivreEm) { tFaixa = setTimeout(soltarFrases, faixaLivreEm - agora); return; }
    const id = frasesEspera.shift();
    const b = document.createElement("span");
    b.className = "frase" + (APLAUSOS.has(id) ? "" : " zoa");
    b.textContent = FRASES[id];
    elFaixa.appendChild(b);
    elFaixa.classList.add("ligada");
    clearTimeout(tSumirFaixa);
    const largura = elFaixa.clientWidth, w = b.offsetWidth;
    const velocidade = Math.max(220, largura / 7);          // px por segundo: atravessa a tela em ~7 s
    const duracao = (largura + w) / velocidade * 1000;
    b.animate([{ transform: `translateX(${largura}px)` }, { transform: `translateX(${-w}px)` }],
              { duration: duracao, easing: "linear", fill: "forwards" })
      .finished.then(() => {
        b.remove();
        if (!elFaixa.childElementCount && !frasesEspera.length)
          tSumirFaixa = setTimeout(() => elFaixa.classList.remove("ligada"), 400);
      });
    faixaLivreEm = agora + (w + largura * 0.04) / velocidade * 1000;   // a próxima entra logo atrás
    if (frasesEspera.length) tFaixa = setTimeout(soltarFrases, faixaLivreEm - agora);
  }

  // mensagem escrita no celular: entra numa faixa no alto da tela, longe da letra (no meio e embaixo).
  // No máximo 3 de cada vez; as outras esperam a vez (até 12 na espera).
  const RECADOS_NA_TELA = 3, recadosEspera = [];
  let elRecados = null;
  function recado(texto) {
    if (recadosEspera.length < 12) recadosEspera.push(texto);
    soltarRecados();
  }
  function soltarRecados() {
    if (!elRecados) {
      elRecados = document.createElement("div");
      elRecados.className = "recados";
      elReacoes.appendChild(elRecados);
    }
    while (recadosEspera.length && elRecados.childElementCount < RECADOS_NA_TELA) {
      const b = document.createElement("span");
      b.className = "recado";
      b.textContent = "💬 " + recadosEspera.shift();
      elRecados.appendChild(b);
      setTimeout(() => { b.remove(); soltarRecados(); }, 6000);
    }
  }

  // 🍅 é atirado: voa de baixo até um ponto da tela e estoura, deixando a mancha por um tempo
  // Os efeitos ficam nas faixas laterais (até ~16% de cada lado) para não tampar a letra no meio.
  const naLateral = (largura) => { const x = Math.random() * largura; return Math.random() < 0.5 ? x : 100 - largura + x; };
  function tomate() {
    if (elReacoes.querySelectorAll(".splat").length >= 10) return;
    const x = 8 + naLateral(6), y = 15 + Math.random() * 55;  // centro da mancha: 8–14% ou 86–92%
    const t = document.createElement("span");
    t.className = "tomate";
    t.textContent = "🍅";
    t.style.setProperty("--x", x + "%");
    t.style.setProperty("--y", y + "%");
    t.style.setProperty("--de", ((Math.random() - 0.5) * 40).toFixed(1) + "vw");
    elReacoes.appendChild(t);
    setTimeout(() => {
      t.remove();
      const s = document.createElement("span");
      s.className = "splat";
      s.style.left = x + "%"; s.style.top = y + "%";
      s.style.setProperty("--giro", Math.round(Math.random() * 360) + "deg");
      elReacoes.appendChild(s);
      setTimeout(() => s.remove(), 3200);
    }, 520);
  }

  function mostrarReacoes(lista) {
    if (!telaPalco.classList.contains("ativa")) return;  // só durante a música
    for (const emoji of lista.slice(0, 15)) {
      if (emoji === "🍅") { tomate(); continue; }
      if (FRASES[emoji]) { balao(emoji); continue; }
      if (emoji.startsWith("m:")) { recado(emoji.slice(2)); continue; }
      if (elReacoes.childElementCount >= 60) break;      // chuva demais atrapalha a letra
      const el = document.createElement("span");
      el.className = "reacao" + (emoji === "👎" ? " vaia" : "");
      el.textContent = emoji;
      const dur = 3.2 + Math.random() * 1.6;
      el.style.setProperty("--x", (Math.random() < 0.5 ? 1 : 84) + Math.random() * 10 + "%");  // borda esquerda do emoji (~5% de largura): 1–11% ou 84–94%
      el.style.setProperty("--balanco", ((Math.random() - 0.5) * 4).toFixed(1) + "vw");
      el.style.setProperty("--dur", dur.toFixed(2) + "s");
      el.style.animationDelay = (Math.random() * 0.4).toFixed(2) + "s";
      elReacoes.appendChild(el);
      setTimeout(() => el.remove(), (dur + 0.6) * 1000);
    }
    if (!atual || !elCartao.hidden || !histEm) return;  // só conta com a música rolando
    for (const e of lista) { if (e.startsWith("m:")) continue; if (APLAUSOS.has(e)) reacoesMusica++; else zoeirasMusica++; }
    clearTimeout(tSalvarReacoes);
    tSalvarReacoes = setTimeout(() => {
      const h = ler("historico", []), x = h.find((y) => y.em === histEm);
      if (x) { x.reacoes = reacoesMusica; x.zoeiras = zoeirasMusica; guardar("historico", h); }
    }, 800);
  }

  function renderResumo() {
    const h = daNoite(ler("historico", []));
    // pódio: a melhor nota de cada cantor (ou dupla)
    const melhores = new Map();
    for (const r of lerRanking()) if (!melhores.has(normalizar(r.cantor))) melhores.set(normalizar(r.cantor), r);
    const podio = [...melhores.values()].slice(0, 3);
    const MEDALHA = ["🥇", "🥈", "🥉"];
    $("#resumo-podio").innerHTML = podio.map((r, i) =>
      `<li class="lugar-${i + 1}"><span class="medalha">${MEDALHA[i]}</span><b>${escapar(r.cantor)}</b><span>${escapar(r.titulo)}</span><strong>${r.nota}</strong></li>`).join("");
    $("#resumo-podio-bloco").hidden = !podio.length;

    // quem mais cantou (num dueto conta para os dois)
    const cont = new Map();
    for (const x of h) for (const p of pessoas(x.cantor)) {
      const k = normalizar(p), c = cont.get(k) || { nome: p, n: 0 };
      c.n++; cont.set(k, c);
    }
    const top = [...cont.values()].sort((a, b) => b.n - a.n || a.nome.localeCompare(b.nome, "pt")).slice(0, 5);
    const lider = top.length && top[0].n > (top[1] ? top[1].n : 0);
    $("#resumo-cantores").innerHTML = top.map((c, i) =>
      `<li class="${i === 0 && lider ? "lider" : ""}"><b>${escapar(c.nome)}</b><span>${c.n} ${c.n === 1 ? "música" : "músicas"}</span></li>`).join("");
    $("#resumo-cantores-bloco").hidden = !top.length;

    // música mais cantada
    const porMusica = new Map();
    for (const x of h) { const c = porMusica.get(x.id) || { ...x, n: 0 }; c.n++; porMusica.set(x.id, c); }
    const mus = [...porMusica.values()].sort((a, b) => b.n - a.n)[0];
    $("#resumo-musica").innerHTML = !mus ? "" : mus.n > 1
      ? `<b>${escapar(mus.titulo)}</b><span>${escapar(mus.artista)} · cantada ${mus.n} vezes</span>`
      : `<b>Nenhuma repetida</b><span>Cada música foi cantada uma vez. Que variedade!</span>`;
    $("#resumo-musica-bloco").hidden = !mus;

    // queridinho da plateia: quem recebeu mais reações pelo celular na noite
    const plateia = new Map();
    for (const x of h) if (x.reacoes && x.cantor) {
      const k = normalizar(x.cantor), c = plateia.get(k) || { nome: x.cantor, n: 0 };
      c.n += x.reacoes; plateia.set(k, c);
    }
    const fav = [...plateia.values()].sort((a, b) => b.n - a.n)[0];
    $("#resumo-plateia").innerHTML = fav ? `<b>${escapar(fav.nome)}</b><span>${fav.n} ${fav.n === 1 ? "aplauso" : "aplausos"} pelo celular</span>` : "";
    $("#resumo-plateia-bloco").hidden = !fav;

    // mais zoado: quem levou mais tomate, vaia e companhia (tudo na brincadeira)
    const zoados = new Map();
    for (const x of h) if (x.zoeiras && x.cantor) {
      const k = normalizar(x.cantor), c = zoados.get(k) || { nome: x.cantor, n: 0 };
      c.n += x.zoeiras; zoados.set(k, c);
    }
    const zoado = [...zoados.values()].sort((a, b) => b.n - a.n)[0];
    $("#resumo-zoado").innerHTML = zoado ? `<b>${escapar(zoado.nome)}</b><span>${zoado.n} ${zoado.n === 1 ? "tomate, vaia e afins" : "tomates, vaias e afins"} 🍅</span>` : "";
    $("#resumo-zoado-bloco").hidden = !zoado;

    const duetos = h.filter((x) => pessoas(x.cantor).length > 1).length;
    $("#resumo-numeros").textContent = !h.length && !podio.length
      ? "Ninguém cantou ainda hoje. Bora começar! 🎤"
      : [`${h.length} ${h.length === 1 ? "música" : "músicas"}`, `${cont.size} ${cont.size === 1 ? "cantor" : "cantores"}`,
         duetos ? `${duetos} ${duetos === 1 ? "dueto" : "duetos"}` : ""].filter(Boolean).join(" · ");
  }

  function mostrarResumo(ligar) {
    if (ligar) renderResumo();
    elResumo.hidden = !ligar;
    if (ligar && !TELAO) $("#resumo-fechar").focus();
  }
  $("#btn-resumo").addEventListener("click", () => {
    if (telaoLigado()) { enviarTelao({ acao: "resumo" }); avisoCel("🎉 Resumo no telão. Clique em Resumo de novo (ou ⏹) para fechar."); }
    else mostrarResumo(true);
  });
  $("#resumo-fechar").addEventListener("click", () => mostrarResumo(false));
  elResumo.addEventListener("click", (e) => { if (e.target === elResumo) mostrarResumo(false); });
  $("#resumo-zerar").addEventListener("click", () => {
    if (confirm("Zerar a noite? Apaga o ranking e a lista de quem cantou.")) {
      guardar("ranking", []); guardar("historico", []); renderResumo();
    }
  });

  // ------------------------------------------------------------ teclado
  // Teclas do palco; o controle remoto do notebook manda as mesmas teclas para o telão.
  function teclaPalco(k) {
    if (!telaPalco.classList.contains("ativa")) {  // telão na espera
      if ([" ", "Enter", "n", "N"].includes(k) && fila.length) { proximaDaFila(); return true; }
      if (k === "f" || k === "F") { telaCheia(); return true; }
      return false;
    }
    acordar();
    if (!elNota.hidden) {  // tela da nota: Enter / espaço / N continuam
      if (["Enter", " ", "n", "N"].includes(k)) { continuarNota(); return true; }
      return false;
    }
    switch (k) {
      case " ": alternar(); return true;
      case "Enter": if (!elCartao.hidden) { comecar(); return true; } return false;
      case "ArrowLeft": pular(-5); return true;
      case "ArrowRight": pular(5); return true;
      case "ArrowUp": volPlay = Math.min(100, volPlay + 10); guardar("volPlay", volPlay); aplicarVolumes(); return true;
      case "ArrowDown": volPlay = Math.max(0, volPlay - 10); guardar("volPlay", volPlay); aplicarVolumes(); return true;
      case "[": if (!ehYT()) ajustarOffset(-0.1); return true;
      case "]": if (!ehYT()) ajustarOffset(0.1); return true;
      case "f": case "F": telaCheia(); return true;
      case "n": case "N": pularSuave(); return true;
      case "p": case "P": pularIntro(); return true;
      case "Escape": if (!document.fullscreenElement) pararSuave(); return true;
    }
    return false;
  }

  document.addEventListener("keydown", (e) => {
    if (TELAO && !telaoAtivo) { e.preventDefault(); ativarTelao(); return; }
    if (!elResumo.hidden) {
      if (["Escape", "Enter", " "].includes(e.key)) { e.preventDefault(); mostrarResumo(false); }
      return;
    }
    if (dlg.open || dlgRanking.open) return;
    const digitando = e.target.matches("input[type=search], input:not([type]), input[type=text]");

    if (telaBib.classList.contains("ativa")) {
      if (e.key === "/" && !digitando) { e.preventDefault(); elBusca.focus(); elBusca.select(); }
      if (e.key === "Escape" && digitando) { elBusca.value = ""; renderLista(); }
      return;
    }
    if (e.target.matches("input[type=range]") && e.key.startsWith("Arrow")) return;
    if (teclaPalco(e.key)) e.preventDefault();
  });

  window.addEventListener("resize", () => posicionar(idxAtivo));

  // ============================================================ CELULAR
  // Os convidados abrem http://IP-deste-computador:porta/celular.html (QR code na fila),
  // escolhem a música e o nome; o servidor local guarda o pedido e aqui ele entra na fila.
  // Só funciona pelo servidor (atalho "Abrir Karaokê" ou app do Mac), não por file://.
  const cel = { ligado: false, sessao: "", visto: 0, tPub: 0 };
  const elAvisoCel = $("#aviso-cel");
  let tAvisoCel = 0;
  function avisoCel(txt) {
    elAvisoCel.textContent = txt;
    elAvisoCel.classList.add("ver");
    clearTimeout(tAvisoCel);
    tAvisoCel = setTimeout(() => elAvisoCel.classList.remove("ver"), 5000);
  }

  function desenharQR(el, texto) {
    if (typeof qrcode !== "function") return false;
    const q = qrcode(0, "M");
    q.addData(texto); q.make();
    const n = q.getModuleCount();
    let d = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    el.innerHTML = `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${d}" fill="#000"/></svg>`;
    return true;
  }

  // a fila vai para o servidor, para os celulares mostrarem "quem canta agora" e a vez de cada um
  function publicarFila() {
    if (!cel.ligado) return;
    clearTimeout(cel.tPub);
    cel.tPub = setTimeout(() => {
      const info = (f) => { const m = porId(f.id); return { cantor: f.cantor || "", titulo: m ? m.titulo : "?", artista: m ? m.artista : "" }; };
      let agora = atual ? { cantor: atual.cantor || "", titulo: atual.musica.titulo, artista: atual.musica.artista } : null;
      if (telaoLigado()) {
        const m = telao.agora && porId(telao.agora.id);
        agora = m ? { cantor: telao.agora.cantor || "", titulo: m.titulo, artista: m.artista } : null;
      }
      const corpo = {
        sessao: cel.sessao, vistos: cel.visto, agora,
        fila: fila.map(info),
      };
      fetch("api/fila", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) }).catch(() => {});
    }, 150);
  }

  // Devolve true quando teve novidade (pedido ou sessão nova), para buscar de novo na hora.
  async function buscarPedidos() {
    try {
      // espera=1: o servidor segura a resposta até chegar um pedido (até 20 s). Assim o pedido aparece
      // na hora, e sem depender de relógio: com a janela do notebook escondida, os relógios atrasam.
      const r = await fetch(`api/pedidos?desde=${cel.visto}&espera=1`, { cache: "no-store" });
      if (!r.ok) return false;
      const d = await r.json();
      if (d.sessao !== cel.sessao) {  // o servidor foi reiniciado: a contagem recomeça
        cel.sessao = d.sessao; cel.visto = 0;
        if (d.pedidos.length === 0) { guardar("celular", { sessao: cel.sessao, visto: 0 }); return true; }
      }
      let novos = 0;
      for (const p of d.pedidos) {
        cel.visto = Math.max(cel.visto, p.n);
        const m = porId(p.id);
        if (!m) continue;
        inserirNaFila({ id: m.id, cantor: p.cantor, cel: true });
        if (p.cantor) lembrarNomes(p.cantor);
        novos++;
        avisoCel(`📱 ${p.cantor} pediu “${m.titulo}”`);
      }
      guardar("celular", { sessao: cel.sessao, visto: cel.visto });
      if (novos) { guardar("nomes", nomes); salvarFila(); }
      else if (d.pedidos.length) publicarFila();
      return d.pedidos.length > 0;
    } catch { return false; }
  }

  async function lacoPedidos() {
    for (;;) {
      const t0 = Date.now();
      const novidade = await buscarPedidos();
      // resposta vazia e rápida = erro ou servidor sem espera: dá um respiro antes de tentar de novo
      if (!novidade && Date.now() - t0 < 1000) await new Promise((ok) => setTimeout(ok, 2000));
    }
  }

  // "karaoke.local/celular.html · ou 192.168.0.5/celular.html" (o IP fica de reserva para quem o nome não abrir)
  function enderecoCel(info) {
    const curto = (u) => u.replace(/^https?:\/\//, "");
    return info.celular_ip && info.celular_ip !== info.celular
      ? `${curto(info.celular)}  ·  ou ${curto(info.celular_ip)}` : curto(info.celular);
  }

  async function iniciarCelular() {
    if (!/^https?:$/.test(location.protocol)) return;
    let info;
    try {
      const r = await fetch("api/info", { cache: "no-store" });
      if (!r.ok) return;            // servidor antigo, sem pedidos pelo celular
      info = await r.json();
    } catch { return; }
    if (TELAO) {  // o telão mostra o código e as reações; quem busca os pedidos e publica a fila é o notebook
      if (info.celular && desenharQR($("#espera-qr"), info.celular)) {
        $("#espera-url").textContent = enderecoCel(info);
        $("#espera-cel").hidden = false;
      }
      // As reações o próprio telão busca: ele fica sempre visível na TV. Se dependesse do notebook,
      // com a janela dele escondida ou minimizada o Chrome atrasa os relógios e as reações somem.
      setInterval(buscarEventos, 700);
      return;
    }
    const salvo = ler("celular", {});
    cel.sessao = info.sessao;
    cel.visto = salvo.sessao === info.sessao ? (salvo.visto || 0) : 0;
    cel.ligado = true;
    if (info.celular && desenharQR($("#cel-qr"), info.celular)) {
      desenharQR($("#cel-qr-grande"), info.celular);
      $("#cel-url").textContent = enderecoCel(info);
      $("#cel-cartao").hidden = false;
    }
    publicarFila();
    lacoPedidos();
  }

  // reações mandadas pelo celular: vão direto para o telão
  const ev = { sessao: "", visto: 0, ocupado: false };
  async function buscarEventos() {
    if (ev.ocupado) return;
    ev.ocupado = true;
    try {
      const r = await fetch(`api/eventos?desde=${ev.visto}`, { cache: "no-store" });
      if (!r.ok) return;  // servidor antigo, sem reações
      const d = await r.json();
      const lista = Array.isArray(d.eventos) ? d.eventos : [];
      if (d.sessao !== ev.sessao) {
        const primeira = !ev.sessao;
        ev.sessao = d.sessao; ev.visto = 0;
        // ao abrir o player, não repete as reações antigas
        if (primeira) { ev.visto = lista.reduce((a, e) => Math.max(a, e.n), 0); return; }
      }
      const emojis = [];
      for (const e of lista) {
        ev.visto = Math.max(ev.visto, e.n);
        if (e.tipo === "reacao") emojis.push(e.valor);
        else if (e.tipo === "mensagem" && typeof e.valor === "string") emojis.push("m:" + e.valor.slice(0, 60));  // texto livre
      }
      if (emojis.length && TELAO) mostrarReacoes(emojis);
    } catch {} finally { ev.ocupado = false; }
  }
  $("#cel-cartao").addEventListener("click", () => $("#dlg-celular").showModal());

  // ============================================================ TELÃO (duas telas)
  // O notebook escreve "karaoke.cmd"; o telão escreve "karaoke.telao" (estado + batimento a cada 1 s).
  // O evento "storage" avisa a outra janela. A fila ("karaoke.fila") é a mesma nas duas.
  let telao = TELAO ? null : ler("telao", null);  // último estado recebido do telão (no notebook)
  let telaoAtivo = false;                           // o telão já recebeu o clique que libera som/tela cheia
  let ultimoAgora = null;
  const telaoLigado = () => !TELAO && !!telao && Date.now() - telao.t < 5000;
  const enviarTelao = (cmd) => guardar("cmd", { ...cmd, t: Date.now(), n: Math.random() });
  // A música só toca no telão. Se ele não estiver aberto, abre; o comando fica guardado e roda
  // quando o telão receber o clique de ativação (vale por 10 min).
  // Telão aberto mas ainda sem o clique de ativação: o comando também fica guardado (antes ia direto
  // e a música carregava parada atrás da tela "clique para começar").
  function noTelao(cmd) {
    if (telaoLigado() && telao.ativo) return enviarTelao(cmd);
    guardar("telaoPendente", { ...cmd, t: Date.now() });
    if (telaoLigado()) renderRemoto(); else abrirTelao();
  }

  // O navegador deixa tocar com som sem clique? (o atalho "Abrir Karaokê" abre o Chrome/Edge assim)
  // Um AudioContext criado sem clique só fica "running" quando a reprodução automática está liberada.
  function podeTocarSozinho() {
    if (window.KARAOKE_NATIVO) return true;  // janela do app do Mac/Windows: o próprio app libera o som
    try {
      if (navigator.getAutoplayPolicy) return navigator.getAutoplayPolicy("mediaelement") === "allowed";
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      const ctx = new Ctx();
      const ok = ctx.state === "running";
      ctx.close().catch(() => {});
      return ok;
    } catch { return false; }
  }

  function estadoTelao() {
    if (!TELAO) return;
    const estado = !telaPalco.classList.contains("ativa") ? "espera" : !elNota.hidden ? "nota"
      : !elCartao.hidden ? (timerContagem ? "contagem" : "cartao") : tocando() ? "tocando" : "pausado";
    guardar("telao", { t: Date.now(), ativo: telaoAtivo, estado,
                       agora: atual ? { id: atual.musica.id, cantor: atual.cantor || "" } : null });
  }

  function ativarTelao() {
    if (telaoAtivo) return;
    telaoAtivo = true;
    $("#telao-ativar").hidden = true;
    if (!appMac) document.documentElement.requestFullscreen().catch(() => {});
    // o notebook pediu uma música / começar a fila antes de o telão existir
    const pendente = ler("telaoPendente", null);
    guardar("telaoPendente", null);
    if (pendente && Date.now() - pendente.t < 600000) executarNoTelao({ ...pendente, t: Date.now() });
    estadoTelao();
  }

  function executarNoTelao(c) {
    if (!c || Date.now() - c.t > 10000) return;  // comando velho (janela recarregada)
    if (c.acao === "cantar") abrirPalco(c.item, false);
    else if (c.acao === "proxima") telaPalco.classList.contains("ativa") ? pularSuave() : proximaDaFila();
    else if (c.acao === "comecar") { if (!telaPalco.classList.contains("ativa")) proximaDaFila(); }
    else if (c.acao === "resumo") mostrarResumo(elResumo.hidden);
    else if (c.acao === "parar" && !elResumo.hidden) mostrarResumo(false);  // ⏹ fecha o resumo, sem parar a música
    else if (c.acao === "parar") pararSuave();
    else if (c.acao === "tecla") teclaPalco(c.tecla);
    else if (c.acao === "reacoes" && Array.isArray(c.lista)) mostrarReacoes(c.lista.map(String));
    estadoTelao();
  }

  function renderEspera() {
    const n = 6;
    $("#espera-lista").innerHTML = fila.slice(0, n).map((f) => {
      const m = porId(f.id);
      return `<li><b>${escapar(f.cantor || "Sem nome")}</b><span>${escapar(m.titulo)} — ${escapar(m.artista)}</span></li>`;
    }).join("");
    $("#espera-mais").textContent = fila.length > n ? `e mais ${fila.length - n} na fila` : "";
    $("#espera-vazia").hidden = fila.length > 0;
  }

  // ---- no notebook: botão "Abrir telão" e controle remoto
  const btnTelao = $("#btn-telao"), elRemoto = $("#remoto");
  const ROTULO_ESTADO = { cartao: "esperando começar ⏯", contagem: "começa em instantes ⏯", tocando: "tocando", pausado: "pausado", nota: "mostrando a nota" };

  function renderRemoto() {
    const lig = telaoLigado();
    elRemoto.hidden = !lig;
    btnTelao.setAttribute("aria-pressed", lig);
    btnTelao.textContent = lig ? "🖥 Telão ligado" : "🖥 Abrir telão";
    btnTelao.title = lig ? "Mostrar a janela do telão de novo (se ficou escondida)" : "Abre o palco numa segunda janela, para pôr na TV ou no projetor";
    const m = lig && telao.agora ? porId(telao.agora.id) : null;
    if (lig) {
      $("#remoto-agora").innerHTML = !telao.ativo
        ? (ler("telaoPendente", null) ? "<b>Clique uma vez na janela do telão</b><span>e a música começa em seguida</span>"
                                   : "<b>Clique uma vez na janela do telão</b><span>para liberar o som e a tela cheia</span>")
        : m ? `<b>${escapar(telao.agora.cantor || m.titulo)}</b><span>${escapar(m.titulo)} — ${escapar(m.artista)} · ${ROTULO_ESTADO[telao.estado] || ""}</span>`
        : "<b>Na espera</b><span>Escolha uma música ou comece a fila</span>";
    }
    $("#btn-comecar-fila").disabled = !fila.length || (lig && telao.estado !== "espera");
    const id = m ? m.id : "";
    if (id !== ultimoAgora) { ultimoAgora = id; publicarFila(); }
  }

  let janelaTelao = null;
  async function abrirTelao() {
    if (telaoLigado()) {  // já aberto (talvez escondido atrás de outra janela ou minimizado): traz para a frente
      const nativo = window.webkit?.messageHandlers?.karaoke || window.chrome?.webview;
      if (nativo) { nativo.postMessage("telao"); return; }  // no app, quem traz a janela é o app
      const w = janelaTelao && !janelaTelao.closed ? janelaTelao : window.open("", "karaoke-telao");
      if (w) { janelaTelao = w; w.focus(); }
      avisoCel("Telão trazido para a frente. Para fechar, feche aquela janela.");
      return;
    }
    janelaTelao = window.open("index.html?tela=palco", "karaoke-telao", "popup,width=1280,height=720");
    if (!janelaTelao) { guardar("telaoPendente", null); alert("O navegador bloqueou a janela do telão.\n\nPermita pop-ups para este endereço (ícone na barra de endereço) e clique de novo."); return; }
    // Chrome/Edge: se houver outra tela, já leva a janela para ela (o navegador pede permissão uma vez)
    if (window.KARAOKE_NATIVO) return;  // no app, quem leva o telão para a outra tela é o app
    try {
      if ("getScreenDetails" in window) {
        const d = await window.getScreenDetails();
        const outra = d.screens.find((x) => x !== d.currentScreen);
        if (outra) { janelaTelao.moveTo(outra.availLeft, outra.availTop); janelaTelao.resizeTo(outra.availWidth, outra.availHeight); }
      }
    } catch {}
  }
  btnTelao.addEventListener("click", abrirTelao);

  elRemoto.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.acao) enviarTelao({ acao: b.dataset.acao });
    else if (b.dataset.tecla) enviarTelao({ acao: "tecla", tecla: b.dataset.tecla });
  });

  // ---- nas duas janelas: o que a outra mudou
  window.addEventListener("storage", (e) => {
    if (!e.key || !e.key.startsWith("karaoke.")) return;
    const k = e.key.slice(8);
    if (k === "fila") { fila = ler("fila", []).filter((f) => MUSICAS.some((m) => m.id === f.id)); renderFila(); }
    else if (k === "volPlay") { volPlay = ler("volPlay", volPlay); aplicarVolumes(); }
    else if (k === "pontuacao") {
      pontuacaoLigada = ler("pontuacao", true);
      if (!pontuacaoLigada) P.desligar();
      mostrarBotaoPontuacao();
    }
    else if (k === "microfone") {  // escolhido no notebook: o telão, que escuta, troca na hora
      preencherMics().then(() => { if (P.ligado) P.ligar(micEscolhido()).catch(() => {}); });
    }
    else if (TELAO && k === "cmd") { try { executarNoTelao(JSON.parse(e.newValue)); } catch {} }
    else if (!TELAO && k === "telao") { telao = ler("telao", null); renderRemoto(); }
  });

  // ------------------------------------------------------------ início
  iniciarCelular();
  if (TELAO) {
    document.title = "Karaokê — Telão";
    mostrarTela("bib");  // = espera
    $("#telao-ativar").addEventListener("click", ativarTelao);
    if (podeTocarSozinho()) {
      ativarTelao();  // sem tela de ativação: a música pedida no notebook já entra com a contagem
      // tela cheia ainda precisa de um clique (ou F): qualquer clique no telão a liga
      if (!appMac) document.addEventListener("click", () => { if (!document.fullscreenElement) telaCheia(); });
    } else {
      $("#telao-ativar").hidden = false;
    }
    renderFila();
    setInterval(estadoTelao, 1000);
    window.addEventListener("pagehide", () => guardar("telao", null));
  } else {
    renderGeneros();
    renderArtistas();
    renderLista();
    renderFila();
    renderRemoto();
    setInterval(renderRemoto, 2000);
    elBusca.focus();
  }
})();
