#!/usr/bin/env python3
"""Servidor local do Karaokê (Mac/Linux): serve a pasta da biblioteca para o YouTube poder tocar
dentro do player, e recebe os pedidos de música feitos pelo celular (mesmo Wi-Fi).
Suporta Range (pular para um ponto da música). Iniciado pelo atalho "Abrir Karaokê (Mac).command".

API do celular (a mesma no servidor.ps1 do Windows e no app do Mac):
  GET  /api/info              {"celular": "http://karaoke.local/celular.html" (ou com o IP) ou null,
                               "celular_ip": "http://IP:porta/celular.html" ou null, "sessao": "..."}
  POST /api/pedido            {"id": "...", "cantor": "..."}  -> {"ok": true, "n": N, "sessao": "..."}
  GET  /api/pedidos?desde=N   {"sessao": "...", "pedidos": [{"n", "id", "cantor"}, ...]}
       &espera=1              se não houver pedido novo, segura a resposta até chegar um (no máximo 20 s)
  GET  /api/fila              o que o player publicou (a fila, para mostrar no celular); cabeçalho X-Fila-Versao
       ?versao=V&espera=1     segura a resposta até a fila mudar da versão V (no máximo 20 s)
  POST /api/fila              só o próprio computador (o player) pode publicar
  POST /api/evento            {"tipo": "reacao", "valor": "🔥"}  (reação para quem está cantando)
                              {"tipo": "mensagem", "valor": "texto livre"}  (até 40 letras; 5 seguidas, depois 1 a cada 20 s por celular)
  GET  /api/eventos?desde=N   {"sessao": "...", "eventos": [{"n", "tipo", "valor"}, ...]}
"""
import http.server
import json
import os
import re
import secrets
import socket
import socketserver
import sys
import threading
import time
import webbrowser
from pathlib import Path
from urllib.parse import parse_qs, urlparse

PASTA = Path(__file__).resolve().parent.parent  # a pasta biblioteca
SESSAO = secrets.token_hex(4)
MAX_PEDIDOS = 500
MAX_EVENTOS = 300
# só estes passam (a mesma lista no celular.js e no servidor.ps1)
# aplausos: 👏 😍 🔥 🤩 · zueira: 🍅 👎 😂 🤡 🥱 🐔 🙉 💩
REACOES = {"👏", "😍", "🔥", "🤩", "🍅", "👎", "😂", "🤡", "🥱", "🐔", "🙉", "💩",
           # frases (o texto fica no app.js e no celular.html)
           "f:arrasou", "f:quevoz", "f:amei", "f:bis", "f:idolo", "f:patrao", "f:freddie", "f:saidai", "f:microfone", "f:franguinho", "f:porco"}

trava = threading.Lock()
mudou = threading.Condition(trava)  # acorda quem espera um pedido novo ou uma fila nova
ESPERA_MAX = 20       # segundos que um GET com espera=1 fica aguardando
pedidos = []          # [{"n", "id", "cantor"}]
contador = 0
eventos = []          # [{"n", "tipo", "valor"}] reações mandadas pelo celular
MENSAGEM_MAX = 40     # letras da mensagem livre (o mesmo no celular.html e no servidor.ps1)
MENSAGEM_SEGUIDAS = 5    # cada celular pode mandar 5 de uma vez...
MENSAGEM_INTERVALO = 20  # ...e depois ganha mais uma a cada 20 s (até voltar a ter 5)
saldo_mensagens = {}  # IP do celular -> (mensagens disponíveis, hora da conta)


def limpar_mensagem(t):
    """Tira quebras de linha, caracteres de controle e espaços repetidos; None se ficar vazia ou longa demais."""
    t = re.sub(r"[\x00-\x1f\x7f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t if 0 < len(t) <= MENSAGEM_MAX else None
contador_eventos = 0
fila_publicada = b'{"fila":[],"agora":null}'
versao_fila = 0
porta_em_uso = 0


def ip_da_rede():
    """IP deste computador no Wi-Fi/rede (nada é enviado: só pergunta ao sistema qual seria a saída)."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return None if ip.startswith(("127.", "169.254.", "0.")) else ip
    except OSError:
        return None


# ---------------------------------------------------------------- lista de músicas atualizada pelo GitHub
# Ao abrir, baixa o youtube.js do repositório (só leitura, nada é enviado). Se for mais novo que o desta
# pasta, guarda numa cópia e serve essa no lugar — o notebook, o telão e os celulares pegam a mesma lista.
# Sem internet, segue com a lista daqui.
LISTA_GITHUB = "https://raw.githubusercontent.com/sidneyamorim1/Karaok-/main/youtube.js"
PREFIXO_LISTA = "window.KARAOKE_YOUTUBE ="


def pasta_dados():
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/Karaoke"
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Karaoke"
    return Path.home() / ".karaoke"


LISTA_CACHE = pasta_dados() / "youtube.js"
lista_servida = PASTA / "youtube.js"


def data_da_lista(texto):
    """atualizado_em da lista, ou None se o arquivo não for só a lista (dados JSON, nenhum código)."""
    texto = texto.lstrip("\ufeff").strip()
    if not texto.startswith(PREFIXO_LISTA):
        return None
    try:
        d = json.loads(texto[len(PREFIXO_LISTA):].strip().rstrip(";"))
    except ValueError:
        return None
    if not isinstance(d, dict) or not isinstance(d.get("musicas"), list) or not isinstance(d.get("atualizado_em"), str):
        return None
    return d["atualizado_em"]


def data_do_arquivo(caminho):
    try:
        return data_da_lista(caminho.read_text(encoding="utf-8")) or ""
    except OSError:
        return ""


def atualizar_lista():
    global lista_servida
    import urllib.request
    local, guardada = data_do_arquivo(PASTA / "youtube.js"), data_do_arquivo(LISTA_CACHE)
    if guardada > local:
        lista_servida = LISTA_CACHE
    import ssl
    ctx = ssl.create_default_context()
    # Python do python.org no Mac não usa os certificados do sistema: soma os do macOS (a conexão continua verificada)
    if sys.platform == "darwin" and os.path.exists("/etc/ssl/cert.pem"):
        ctx.load_verify_locations("/etc/ssl/cert.pem")
    try:
        with urllib.request.urlopen(LISTA_GITHUB, timeout=5, context=ctx) as r:
            texto = r.read(8 * 1024 * 1024).decode("utf-8")
    except (OSError, ValueError):
        print("Lista de músicas: sem internet agora, usando a deste computador.")
        return
    data = data_da_lista(texto)
    if not data:
        print("Lista de músicas: o arquivo do GitHub veio estranho, usando a deste computador.")
        return
    if data <= max(local, guardada):
        print(f"Lista de músicas: já está em dia ({max(local, guardada)}).")
        return
    LISTA_CACHE.parent.mkdir(parents=True, exist_ok=True)
    tmp = LISTA_CACHE.with_suffix(".tmp")
    tmp.write_text(texto, encoding="utf-8")
    os.replace(tmp, LISTA_CACHE)
    lista_servida = LISTA_CACHE
    print(f"Lista de músicas atualizada pelo GitHub: {texto.count(chr(34) + 'video' + chr(34))} músicas ({data}).")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(PASTA), **k)

    def translate_path(self, path):
        if urlparse(path).path == "/youtube.js":
            return str(lista_servida)
        return super().translate_path(path)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    # ---------------------------------------------------------------- API
    def _json(self, codigo, dados, extra=None):
        corpo = dados if isinstance(dados, bytes) else json.dumps(dados, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(corpo)

    def _corpo(self, limite):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        if n <= 0 or n > limite:
            return None
        return self.rfile.read(n)

    def _do_computador(self):
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def do_GET(self):
        global contador
        url = urlparse(self.path)
        if url.path == "/api/info":
            ip = ip_da_rede()
            pelo_ip = f"http://{ip}{sufixo_porta()}/celular.html" if ip else None
            pelo_nome = f"http://{NOME_LOCAL}{sufixo_porta()}/celular.html" if nome_anunciado else None
            return self._json(200, {"celular": pelo_nome or pelo_ip, "celular_ip": pelo_ip, "sessao": SESSAO})
        if url.path == "/api/pedidos":
            q = parse_qs(url.query)
            try:
                desde = int(q.get("desde", ["0"])[0])
            except ValueError:
                desde = 0
            with trava:
                # desde > contador: o servidor foi reiniciado, responde já para o player ver a sessão nova
                if q.get("espera") == ["1"] and desde <= contador:
                    mudou.wait_for(lambda: contador > desde, timeout=ESPERA_MAX)
                novos = [p for p in pedidos if p["n"] > desde]
            return self._json(200, {"sessao": SESSAO, "pedidos": novos})
        if url.path == "/api/eventos":
            try:
                desde = int(parse_qs(url.query).get("desde", ["0"])[0])
            except ValueError:
                desde = 0
            with trava:
                novos = [e for e in eventos if e["n"] > desde]
            return self._json(200, {"sessao": SESSAO, "eventos": novos})
        if url.path == "/api/fila":
            q = parse_qs(url.query)
            with trava:
                if q.get("espera") == ["1"] and q.get("versao") == [str(versao_fila)]:
                    mudou.wait_for(lambda: q["versao"] != [str(versao_fila)], timeout=ESPERA_MAX)
                corpo, versao = fila_publicada, versao_fila
            return self._json(200, corpo, {"X-Fila-Versao": str(versao)})
        if url.path.startswith("/api/"):
            return self._json(404, {"erro": "não existe"})
        return super().do_GET()

    def do_POST(self):
        global contador, contador_eventos, fila_publicada, versao_fila
        url = urlparse(self.path)
        if url.path == "/api/evento":
            try:
                d = json.loads(self._corpo(512) or b"")
                tipo, valor = str(d.get("tipo", "")), str(d.get("valor", ""))
            except (ValueError, AttributeError):
                return self._json(400, {"erro": "evento inválido"})
            if tipo == "mensagem":
                valor = limpar_mensagem(valor)
                if valor is None:
                    return self._json(400, {"erro": f"mensagem vazia ou com mais de {MENSAGEM_MAX} letras"})
                agora = time.monotonic()
                quem = self.client_address[0]
                with trava:
                    saldo, quando = saldo_mensagens.get(quem, (MENSAGEM_SEGUIDAS, agora))
                    saldo = min(MENSAGEM_SEGUIDAS, saldo + (agora - quando) / MENSAGEM_INTERVALO)
                    if saldo < 1:
                        return self._json(429, {"erro": "espere um pouco", "espera": int((1 - saldo) * MENSAGEM_INTERVALO) + 1})
                    saldo_mensagens[quem] = (saldo - 1, agora)
            elif tipo != "reacao" or valor not in REACOES:
                return self._json(400, {"erro": "evento inválido"})
            with trava:
                contador_eventos += 1
                eventos.append({"n": contador_eventos, "tipo": tipo, "valor": valor})
                del eventos[:-MAX_EVENTOS]
            return self._json(200, {"ok": True})
        if url.path == "/api/pedido":
            bruto = self._corpo(2048)
            try:
                d = json.loads(bruto or b"")
                mid = str(d.get("id", "")).strip()[:80]
                cantor = " ".join(str(d.get("cantor", "")).split())[:80]
            except (ValueError, AttributeError):
                return self._json(400, {"erro": "pedido inválido"})
            if not mid or not cantor:
                return self._json(400, {"erro": "falta a música ou o nome"})
            with trava:
                contador += 1
                pedidos.append({"n": contador, "id": mid, "cantor": cantor})
                del pedidos[:-MAX_PEDIDOS]
                n = contador
                mudou.notify_all()
            return self._json(200, {"ok": True, "n": n, "sessao": SESSAO})
        if url.path == "/api/fila":
            if not self._do_computador():
                return self._json(403, {"erro": "só o computador do karaokê"})
            bruto = self._corpo(128 * 1024)
            try:
                json.loads(bruto or b"")
            except ValueError:
                return self._json(400, {"erro": "fila inválida"})
            with trava:
                fila_publicada = bruto
                versao_fila += 1
                mudou.notify_all()
            return self._json(200, {"ok": True})
        return self._json(404, {"erro": "não existe"})

    # ---------------------------------------------------------------- arquivos (com Range)
    def send_head(self):
        intervalo = self.headers.get("Range")
        caminho = self.translate_path(self.path)
        if not intervalo or not os.path.isfile(caminho):
            return super().send_head()
        m = re.match(r"bytes=(\d*)-(\d*)", intervalo)
        tamanho = os.path.getsize(caminho)
        if not m or (not m.group(1) and not m.group(2)):
            return super().send_head()
        if m.group(1):
            inicio = int(m.group(1))
            fim = int(m.group(2)) if m.group(2) else tamanho - 1
        else:  # bytes=-N (últimos N bytes)
            inicio = max(0, tamanho - int(m.group(2)))
            fim = tamanho - 1
        if inicio >= tamanho:
            self.send_error(416)
            return None
        fim = min(fim, tamanho - 1)
        f = open(caminho, "rb")
        f.seek(inicio)
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(caminho))
        self.send_header("Content-Range", f"bytes {inicio}-{fim}/{tamanho}")
        self.send_header("Content-Length", str(fim - inicio + 1))
        self.end_headers()
        self._restante = fim - inicio + 1
        return f

    def copyfile(self, origem, destino):
        restante = getattr(self, "_restante", None)
        if restante is None:
            return super().copyfile(origem, destino)
        while restante > 0:
            bloco = origem.read(min(64 * 1024, restante))
            if not bloco:
                break
            destino.write(bloco)
            restante -= len(bloco)
        self._restante = None


class Servidor(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    # Mac/Linux: reusa a porta logo depois de fechar o servidor (senão a 80 fica presa por um tempo e ele cai na 8123).
    # Lá isso não deixa dois servidores na mesma porta. No Windows deixaria, então lá fica desligado.
    allow_reuse_address = os.name != "nt"


# Chrome/Edge com reprodução automática liberada: o telão toca a música sem precisar de um clique nele.
# Perfil separado (só do Karaokê), porque essas opções só valem num navegador aberto do zero.
OPCOES_NAVEGADOR = ["--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check"]


def abrir_navegador(url):
    import subprocess
    try:
        if sys.platform == "darwin":
            perfil = Path.home() / "Library/Application Support/Karaoke/Navegador"
            for app in ("Google Chrome", "Microsoft Edge"):
                if Path(f"/Applications/{app}.app").exists():
                    subprocess.Popen(["open", "-na", app, "--args", f"--user-data-dir={perfil}", *OPCOES_NAVEGADOR, url])
                    return
        elif os.name == "nt":
            perfil = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Karaoke" / "Navegador"
            for base in (os.environ.get("PROGRAMFILES"), os.environ.get("PROGRAMFILES(X86)"), os.environ.get("LOCALAPPDATA")):
                for exe in (r"Google\Chrome\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe"):
                    if base and Path(base, exe).exists():
                        subprocess.Popen([str(Path(base, exe)), f"--user-data-dir={perfil}", *OPCOES_NAVEGADOR, url])
                        return
    except OSError:
        pass
    webbrowser.open(url)  # sem Chrome/Edge: navegador padrão (o telão pede um clique para liberar o som)


# Nome no Wi-Fi para o celular: karaoke.local em vez do IP (Bonjour/mDNS).
# Só onde existe o dns-sd (Mac; no Windows, só com o Bonjour instalado). Sem ele, segue com o IP.
NOME_LOCAL = "karaoke.local"
nome_anunciado = False


def sufixo_porta():
    return "" if porta_em_uso == 80 else f":{porta_em_uso}"


def anunciar_nome(ip, porta):
    global nome_anunciado
    import atexit
    import shutil
    import subprocess
    if not ip or not shutil.which("dns-sd"):
        return
    try:
        p = subprocess.Popen(["dns-sd", "-P", "Karaokê", "_http._tcp", "local", str(porta), NOME_LOCAL, ip],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        return
    atexit.register(p.terminate)
    nome_anunciado = True


def main():
    global porta_em_uso
    # "" = aceita o próprio computador e os celulares do mesmo Wi-Fi.
    # Com o nome karaoke.local, tenta antes a porta 80, para o endereço ficar sem ":8123".
    import shutil
    portas = ([80] if shutil.which("dns-sd") else []) + list(range(8123, 8140))
    for porta in portas:
        try:
            srv = Servidor(("", porta), Handler)
            break
        except OSError:
            continue
    else:
        sys.exit("Não achei uma porta livre (8123–8139).")
    porta_em_uso = porta
    url = f"http://localhost{sufixo_porta()}/index.html"
    ip = ip_da_rede()
    anunciar_nome(ip, porta)
    if "--sem-atualizar" not in sys.argv:
        atualizar_lista()
    print(f"Karaokê aberto em {url}")
    if nome_anunciado:
        print(f"Celulares (mesmo Wi-Fi): http://{NOME_LOCAL}{sufixo_porta()}/celular.html")
    if ip:
        print(f"Celulares (pelo IP): http://{ip}{sufixo_porta()}/celular.html")
    print("Deixe esta janela aberta enquanto usa. Para fechar: Ctrl+C ou feche a janela.")
    if "--sem-navegador" not in sys.argv:
        abrir_navegador(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
