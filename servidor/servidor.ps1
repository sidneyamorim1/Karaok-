# Servidor local do Karaoke (Windows): serve a pasta da biblioteca para o YouTube poder tocar
# dentro do player, e recebe os pedidos de musica feitos pelo celular (mesmo Wi-Fi).
# Suporta Range (pular para um ponto da musica). Nao precisa instalar nada nem ser administrador.
# Iniciado pelo atalho "Abrir Karaoke (Windows).bat".
#
# API do celular (a mesma do servidor.py e do app do Mac):
#   GET  /api/info              {"celular": "http://IP:porta/celular.html" ou null, "sessao": "..."}
#   POST /api/pedido            {"id": "...", "cantor": "..."}  -> {"ok": true, "n": N, "sessao": "..."}
#   GET  /api/pedidos?desde=N   {"sessao": "...", "pedidos": [{"n", "id", "cantor"}, ...]}
#        &espera=1              se nao houver pedido novo, segura a resposta ate chegar um (no maximo 20 s)
#   GET  /api/fila              o que o player publicou (a fila, para mostrar no celular); cabecalho X-Fila-Versao
#        ?versao=V&espera=1     segura a resposta ate a fila mudar da versao V (no maximo 20 s)
#   POST /api/fila              so o proprio computador (o player) pode publicar
#   POST /api/evento            {"tipo": "reacao", "valor": "<emoji>"}  (reacao para quem esta cantando)
#   GET  /api/eventos?desde=N   {"sessao": "...", "eventos": [{"n", "tipo", "valor"}, ...]}
#
# (arquivo so com caracteres ASCII: o PowerShell do Windows le .ps1 sem BOM como ANSI)
$ErrorActionPreference = "Stop"
$pasta = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path.TrimEnd("\")
$utf8 = New-Object System.Text.UTF8Encoding($false)
$latin1 = [System.Text.Encoding]::GetEncoding(28591)

$tipos = @{
  ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript; charset=utf-8"; ".css" = "text/css; charset=utf-8"
  ".json" = "application/json; charset=utf-8"; ".mp3" = "audio/mpeg"; ".m4a" = "audio/mp4"; ".ogg" = "audio/ogg"
  ".wav" = "audio/wav"; ".jpg" = "image/jpeg"; ".jpeg" = "image/jpeg"; ".png" = "image/png"; ".webp" = "image/webp"
  ".svg" = "image/svg+xml"; ".txt" = "text/plain; charset=utf-8"; ".lrc" = "text/plain; charset=utf-8"
}

$script:sessao = "{0:x8}" -f (Get-Random -Maximum 2147483647)
$script:pedidos = New-Object System.Collections.ArrayList
$script:contador = 0
$script:eventos = New-Object System.Collections.ArrayList
$script:contadorEventos = 0
# so estes passam (a mesma lista no servidor.py e no celular.js)
# aplausos: palmas, apaixonado, fogo, estrela; zueira: tomate, vaia, rindo, palhaco, sono, galinha, macaco surdo, coco
$reacoes = @(0x1F44F, 0x1F60D, 0x1F525, 0x1F929, 0x1F345, 0x1F44E, 0x1F602, 0x1F921, 0x1F971, 0x1F414, 0x1F649, 0x1F4A9) | ForEach-Object { [char]::ConvertFromUtf32($_) }
# frases (o texto fica no app.js e no celular.html)
$reacoes += @("f:arrasou", "f:quevoz", "f:amei", "f:bis", "f:idolo", "f:patrao", "f:freddie", "f:saidai", "f:microfone", "f:franguinho", "f:porco")
$script:filaPublicada = $utf8.GetBytes('{"fila":[],"agora":null}')
$script:versaoFila = 0
# mensagem livre: ate 40 letras; 5 seguidas, depois 1 a cada 20 s por celular (o mesmo no servidor.py e no celular.js)
$mensagemMax = 40
$mensagemSeguidas = 5
$mensagemIntervalo = 20
$script:saldoMensagens = @{}

function IpDaRede {
  # IP deste computador no Wi-Fi (nenhum pacote e enviado: so pergunta ao sistema qual seria a saida)
  try {
    $s = New-Object System.Net.Sockets.Socket([System.Net.Sockets.AddressFamily]::InterNetwork,
      [System.Net.Sockets.SocketType]::Dgram, [System.Net.Sockets.ProtocolType]::Udp)
    $s.Connect("8.8.8.8", 80)
    $ip = $s.LocalEndPoint.Address.ToString()
    $s.Close()
    if ($ip -match '^(127\.|169\.254\.|0\.)') { return $null }
    return $ip
  } catch { return $null }
}

# ---------------------------------------------------------------- porta (todas as interfaces)
$ouvinte = $null
foreach ($porta in 8123..8139) {
  # IPv6 + IPv4 juntos ("localhost" pode ser ::1); se o IPv6 estiver desligado, so IPv4
  foreach ($modo in "dual", "v4") {
    try {
      if ($modo -eq "dual") {
        $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::IPv6Any, $porta)
        $l.Server.DualMode = $true
      } else {
        $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $porta)
      }
      $l.ExclusiveAddressUse = $true
      $l.Start()
      $ouvinte = $l
      break
    } catch { }
  }
  if ($ouvinte) { break }
}
if (-not $ouvinte) { Write-Host "Nao achei uma porta livre (8123-8139)."; if ($args -notcontains "-SemNavegador") { Read-Host "Enter para sair" }; exit 1 }

$url = "http://localhost:$porta/index.html"
Write-Host "Karaoke aberto em $url"
$ip = IpDaRede
if ($ip) { Write-Host "Celulares (mesmo Wi-Fi): http://${ip}:$porta/celular.html" }
Write-Host "Deixe esta janela aberta enquanto usa. Para fechar, feche esta janela."
Write-Host "Se o Windows perguntar sobre o Firewall, clique em 'Permitir acesso' (para os celulares)."
# ---------------------------------------------------------------- lista de musicas atualizada pelo GitHub
# Ao abrir, baixa o youtube.js do repositorio (so leitura, nada e enviado). Se for mais novo que o desta
# pasta, guarda em %LOCALAPPDATA%\Karaoke\youtube.js e serve esse no lugar. Sem internet, segue com o daqui.
$listaGithub = "https://raw.githubusercontent.com/sidneyamorim1/Karaok-/main/youtube.js"
$listaCache = Join-Path $env:LOCALAPPDATA "Karaoke\youtube.js"
$script:listaServida = Join-Path $pasta "youtube.js"

# atualizado_em da lista, ou $null se o texto nao for so a lista (dados JSON, nenhum codigo)
function DataDaLista([string]$texto) {
  $t = $texto.TrimStart([char]0xFEFF).Trim()
  $prefixo = "window.KARAOKE_YOUTUBE ="
  if (-not $t.StartsWith($prefixo)) { return $null }
  $corpo = $t.Substring($prefixo.Length).Trim().TrimEnd(";")
  try { $o = $corpo | ConvertFrom-Json } catch { return $null }
  if ($null -eq $o -or -not ($o.atualizado_em -is [string]) -or $null -eq $o.musicas) { return $null }
  return $o.atualizado_em
}
function DataDoArquivo([string]$caminho) {
  if (-not [System.IO.File]::Exists($caminho)) { return "" }
  try { $d = DataDaLista ([System.IO.File]::ReadAllText($caminho, $utf8)) } catch { $d = $null }
  if ($d) { return $d } else { return "" }
}
function AtualizarLista {
  $local = DataDoArquivo (Join-Path $pasta "youtube.js")
  $guardada = DataDoArquivo $listaCache
  if ([string]::CompareOrdinal($guardada, $local) -gt 0) { $script:listaServida = $listaCache }
  $melhor = $local; if ([string]::CompareOrdinal($guardada, $local) -gt 0) { $melhor = $guardada }
  try {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12
    $req = [System.Net.HttpWebRequest]::Create($listaGithub)
    $req.Timeout = 6000; $req.ReadWriteTimeout = 6000
    $resp = $req.GetResponse()
    $ms = New-Object System.IO.MemoryStream
    $resp.GetResponseStream().CopyTo($ms); $resp.Close()
    $bytes = $ms.ToArray()
  } catch { Write-Host "Lista de musicas: sem internet agora, usando a deste computador."; return }
  if ($bytes.Length -gt 8MB) { return }
  $data = DataDaLista ($utf8.GetString($bytes))
  if (-not $data) { Write-Host "Lista de musicas: o arquivo do GitHub veio estranho, usando a deste computador."; return }
  if ([string]::CompareOrdinal($data, $melhor) -le 0) { Write-Host "Lista de musicas: ja esta em dia ($melhor)."; return }
  New-Item -ItemType Directory -Force -Path (Split-Path $listaCache) | Out-Null
  [System.IO.File]::WriteAllBytes($listaCache + ".tmp", $bytes)
  Move-Item -LiteralPath ($listaCache + ".tmp") -Destination $listaCache -Force
  $script:listaServida = $listaCache
  Write-Host "Lista de musicas atualizada pelo GitHub ($data)."
}

if ($args -notcontains "-SemAtualizar") { AtualizarLista }
# aviso para o app do Windows (Karaoke.exe), que roda este servidor escondido e espera por esta linha
[Console]::Out.WriteLine("KARAOKE_PRONTO $url")
[Console]::Out.Flush()
if ($args -notcontains "-SemNavegador") {
  # Chrome/Edge com reproducao automatica liberada: o telao toca sem precisar de um clique nele.
  # Perfil separado (so do Karaoke), porque essas opcoes so valem num navegador aberto do zero.
  $perfil = Join-Path $env:LOCALAPPDATA "Karaoke\Navegador"
  $nav = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
           "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
           "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($nav) { Start-Process $nav -ArgumentList "--user-data-dir=`"$perfil`"", "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check", $url }
  else { Start-Process $url }
}

# ---------------------------------------------------------------- respostas
function Enviar($stream, [string]$status, [string]$tipo, [byte[]]$corpo, $extra, $comprimento) {
  if ($null -eq $corpo) { $corpo = [byte[]]@() }
  if ($null -eq $comprimento) { $comprimento = $corpo.Length }
  $h = "HTTP/1.1 $status`r`nContent-Type: $tipo`r`nContent-Length: $comprimento`r`nConnection: close`r`n"
  if ($extra) { foreach ($k in $extra.Keys) { $h += "${k}: $($extra[$k])`r`n" } }
  $cab = $latin1.GetBytes($h + "`r`n")
  $stream.Write($cab, 0, $cab.Length)
  if ($corpo.Length -gt 0) { $stream.Write($corpo, 0, $corpo.Length) }
}

# JSON montado a mao (o ConvertTo-Json do Windows PowerShell 5.1 tem manias com listas)
function Texto($v) {
  if ($null -eq $v) { return "null" }
  if ($v -is [bool]) { if ($v) { return "true" } else { return "false" } }
  if ($v -is [int] -or $v -is [long]) { return [string]$v }
  $t = ([string]$v).Replace("\", "\\").Replace('"', '\"')
  $t = [regex]::Replace($t, '[\x00-\x1f]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
  return '"' + $t + '"'
}
function Objeto($pares) {
  $itens = foreach ($k in $pares.Keys) { (Texto $k) + ":" + $pares[$k] }
  return "{" + ($itens -join ",") + "}"
}

function Json($stream, [string]$status, $obj, $extra) {
  if ($obj -is [byte[]]) { $b = $obj } else { $b = $utf8.GetBytes([string]$obj) }
  $h = @{ "Cache-Control" = "no-store" }
  if ($extra) { foreach ($k in $extra.Keys) { $h[$k] = $extra[$k] } }
  Enviar $stream $status "application/json; charset=utf-8" $b $h $null
}

function DoComputador($cliente) {
  $a = $cliente.Client.RemoteEndPoint.Address
  if ($a.IsIPv4MappedToIPv6) { $a = $a.MapToIPv4() }
  return [System.Net.IPAddress]::IsLoopback($a)
}

# Devolve "esperar" (sem responder) quando o GET pediu espera=1 e ainda nao ha novidade;
# o laco principal guarda a conexao e chama de novo, com $podeEsperar falso quando passam 20 s.
function Api($cliente, $stream, [string]$metodo, [string]$caminho, [byte[]]$corpo, [bool]$podeEsperar = $true) {
  $rota = $caminho.Split("?")[0]
  $espera = $podeEsperar -and ($caminho -match '[?&]espera=1(&|$)')
  if ($metodo -eq "GET" -and $rota -eq "/api/info") {
    $ip = IpDaRede
    $cel = $null
    if ($ip) { $cel = "http://${ip}:$porta/celular.html" }
    return Json $stream "200 OK" (Objeto ([ordered]@{ celular = (Texto $cel); sessao = (Texto $script:sessao) }))
  }
  if ($metodo -eq "GET" -and $rota -eq "/api/pedidos") {
    $desde = 0
    if ($caminho -match 'desde=(\d{1,9})') { $desde = [int]$Matches[1] }
    # desde > contador: o servidor foi reiniciado, responde ja para o player ver a sessao nova
    if ($espera -and $desde -eq $script:contador) { return "esperar" }
    $novos = foreach ($p in $script:pedidos) {
      if ($p.n -gt $desde) { Objeto ([ordered]@{ n = (Texto $p.n); id = (Texto $p.id); cantor = (Texto $p.cantor) }) }
    }
    return Json $stream "200 OK" (Objeto ([ordered]@{ sessao = (Texto $script:sessao); pedidos = "[" + (@($novos) -join ",") + "]" }))
  }
  if ($metodo -eq "GET" -and $rota -eq "/api/eventos") {
    $desde = 0
    if ($caminho -match 'desde=(\d{1,9})') { $desde = [int]$Matches[1] }
    $novos = foreach ($e in $script:eventos) {
      if ($e.n -gt $desde) { Objeto ([ordered]@{ n = (Texto $e.n); tipo = (Texto $e.tipo); valor = (Texto $e.valor) }) }
    }
    return Json $stream "200 OK" (Objeto ([ordered]@{ sessao = (Texto $script:sessao); eventos = "[" + (@($novos) -join ",") + "]" }))
  }
  if ($metodo -eq "POST" -and $rota -eq "/api/evento") {
    $o = $null
    if ($corpo.Length -gt 0 -and $corpo.Length -le 512) { try { $o = $utf8.GetString($corpo) | ConvertFrom-Json } catch { } }
    $tipo = ""; $valor = ""
    if ($o -and $o.tipo -is [string]) { $tipo = $o.tipo }
    if ($o -and $o.valor -is [string]) { $valor = $o.valor }
    if ($tipo -ceq "mensagem") {
      $valor = [regex]::Replace($valor, '[\x00-\x1f\x7f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]', ' ')
      $valor = [regex]::Replace($valor, '\s+', ' ').Trim()
      $letras = [System.Globalization.StringInfo]::new($valor).LengthInTextElements
      if ($letras -lt 1 -or $letras -gt $mensagemMax) { return Json $stream "400 Bad Request" '{"erro":"mensagem vazia ou longa demais"}' }
      $a = $cliente.Client.RemoteEndPoint.Address
      if ($a.IsIPv4MappedToIPv6) { $a = $a.MapToIPv4() }
      $quem = $a.ToString()
      $agora = [DateTime]::UtcNow.Ticks / 1e7
      $saldo = $mensagemSeguidas
      if ($script:saldoMensagens.ContainsKey($quem)) {
        $s = $script:saldoMensagens[$quem]
        $saldo = [math]::Min($mensagemSeguidas, $s.saldo + ($agora - $s.quando) / $mensagemIntervalo)
      }
      if ($saldo -lt 1) { return Json $stream "429 Too Many Requests" ('{"erro":"espere um pouco","espera":' + [int][math]::Ceiling((1 - $saldo) * $mensagemIntervalo) + '}') }
      $script:saldoMensagens[$quem] = @{ saldo = $saldo - 1; quando = $agora }
    }
    elseif (-not ($tipo -ceq "reacao" -and $reacoes -ccontains $valor)) { return Json $stream "400 Bad Request" '{"erro":"evento invalido"}' }
    $script:contadorEventos++
    [void]$script:eventos.Add(@{ n = [int]$script:contadorEventos; tipo = $tipo; valor = $valor })
    while ($script:eventos.Count -gt 300) { $script:eventos.RemoveAt(0) }
    return Json $stream "200 OK" '{"ok":true}'
  }
  if ($metodo -eq "GET" -and $rota -eq "/api/fila") {
    if ($espera -and $caminho -match '[?&]versao=(\d{1,9})' -and [int]$Matches[1] -eq $script:versaoFila) { return "esperar" }
    return Json $stream "200 OK" $script:filaPublicada @{ "X-Fila-Versao" = [string]$script:versaoFila }
  }
  if ($metodo -eq "POST" -and $rota -eq "/api/pedido") {
    $o = $null
    if ($corpo.Length -gt 0 -and $corpo.Length -le 2048) { try { $o = $utf8.GetString($corpo) | ConvertFrom-Json } catch { } }
    if ($null -eq $o) { return Json $stream "400 Bad Request" '{"erro":"pedido invalido"}' }
    $id = ""; $cantor = ""
    if ($o.id -is [string]) { $id = $o.id.Trim() }
    if ($o.cantor -is [string]) { $cantor = ($o.cantor -replace '\s+', ' ').Trim() }
    if ($id.Length -gt 80) { $id = $id.Substring(0, 80) }
    if ($cantor.Length -gt 80) { $cantor = $cantor.Substring(0, 80).Trim() }
    if (-not $id -or -not $cantor) { return Json $stream "400 Bad Request" '{"erro":"falta a musica ou o nome"}' }
    $script:contador++
    [void]$script:pedidos.Add(@{ n = [int]$script:contador; id = $id; cantor = $cantor })
    while ($script:pedidos.Count -gt 500) { $script:pedidos.RemoveAt(0) }
    return Json $stream "200 OK" (Objeto ([ordered]@{ ok = "true"; n = (Texto ([int]$script:contador)); sessao = (Texto $script:sessao) }))
  }
  if ($metodo -eq "POST" -and $rota -eq "/api/fila") {
    if (-not (DoComputador $cliente)) { return Json $stream "403 Forbidden" '{"erro":"so o computador do karaoke"}' }
    $ok = $false
    if ($corpo.Length -gt 0 -and $corpo.Length -le 131072) { try { $null = $utf8.GetString($corpo) | ConvertFrom-Json; $ok = $true } catch { } }
    if (-not $ok) { return Json $stream "400 Bad Request" '{"erro":"fila invalida"}' }
    $script:filaPublicada = $corpo
    $script:versaoFila++
    return Json $stream "200 OK" '{"ok":true}' 
  }
  return Json $stream "404 Not Found" '{"erro":"nao existe"}' 
}

function Arquivo($stream, [string]$metodo, [string]$caminho, $headers) {
  $nao = $utf8.GetBytes("Nao encontrado")
  if ($metodo -ne "GET" -and $metodo -ne "HEAD") { return Enviar $stream "405 Method Not Allowed" "text/plain" $nao $null $null }
  try {
    $rel = [System.Uri]::UnescapeDataString($caminho.Split("?")[0].Split("#")[0]).TrimStart("/")
    if ($rel -eq "") { $rel = "index.html" }
    $alvo = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($pasta, $rel.Replace("/", "\")))
  } catch { return Enviar $stream "404 Not Found" "text/plain" $nao $null $null }
  if ($rel -eq "youtube.js") { $alvo = $script:listaServida }   # a lista mais nova (GitHub ou a daqui)
  elseif (-not $alvo.StartsWith($pasta + "\", [System.StringComparison]::OrdinalIgnoreCase)) { $alvo = "" }
  if (-not $alvo -or -not [System.IO.File]::Exists($alvo)) {
    return Enviar $stream "404 Not Found" "text/plain" $nao $null $null
  }
  $ext = [System.IO.Path]::GetExtension($alvo).ToLower()
  $tipo = "application/octet-stream"
  if ($tipos.ContainsKey($ext)) { $tipo = $tipos[$ext] }
  $fs = [System.IO.File]::OpenRead($alvo)
  try {
    $tamanho = $fs.Length; $inicio = [int64]0; $fim = [int64]($tamanho - 1); $status = "200 OK"
    $extra = [ordered]@{ "Accept-Ranges" = "bytes"; "Cache-Control" = "no-cache" }
    $intervalo = $headers["range"]
    if ($intervalo -and $intervalo -match 'bytes=(\d*)-(\d*)' -and ($Matches[1] -or $Matches[2])) {
      if ($Matches[1]) { $inicio = [int64]$Matches[1]; if ($Matches[2]) { $fim = [Math]::Min([int64]$Matches[2], $tamanho - 1) } }
      else { $inicio = [Math]::Max([int64]0, $tamanho - [int64]$Matches[2]) }
      if ($inicio -ge $tamanho) {
        return Enviar $stream "416 Range Not Satisfiable" "text/plain" $null @{ "Content-Range" = "bytes */$tamanho" } $null
      }
      $status = "206 Partial Content"
      $extra["Content-Range"] = "bytes $inicio-$fim/$tamanho"
    }
    $total = [Math]::Max([int64]0, $fim - $inicio + 1)
    Enviar $stream $status $tipo $null $extra $total
    if ($metodo -eq "GET" -and $total -gt 0) {
      $null = $fs.Seek($inicio, [System.IO.SeekOrigin]::Begin)
      $buf = New-Object byte[] 65536; $restante = $total
      while ($restante -gt 0) {
        $n = $fs.Read($buf, 0, [int][Math]::Min([int64]$buf.Length, $restante))
        if ($n -le 0) { break }
        $stream.Write($buf, 0, $n); $restante -= $n
      }
    }
  } finally { $fs.Close() }
}

# Tenta montar o pedido HTTP com o que chegou. Devolve $null se ainda falta chegar algo.
function LerPedido([byte[]]$dados) {
  $texto = $latin1.GetString($dados)
  $fimCab = $texto.IndexOf("`r`n`r`n")
  if ($fimCab -lt 0) { return $null }
  $linhas = $texto.Substring(0, $fimCab).Split(@("`r`n"), [System.StringSplitOptions]::None)
  $partes = $linhas[0].Split(" ")
  $headers = @{}
  foreach ($l in ($linhas | Select-Object -Skip 1)) {
    $i = $l.IndexOf(":")
    if ($i -gt 0) { $headers[$l.Substring(0, $i).Trim().ToLower()] = $l.Substring($i + 1).Trim() }
  }
  $tam = 0
  if ($headers["content-length"]) { $tam = [int]$headers["content-length"] }
  $inicioCorpo = $fimCab + 4
  if ($dados.Length - $inicioCorpo -lt $tam) { return $null }
  $corpo = New-Object byte[] $tam
  if ($tam -gt 0) { [Array]::Copy($dados, $inicioCorpo, $corpo, 0, $tam) }
  $metodo = ""; $caminho = "/"
  if ($partes.Count -ge 2) { $metodo = $partes[0]; $caminho = $partes[1] }
  return @{ metodo = $metodo; caminho = $caminho; headers = $headers; corpo = $corpo }
}

# ---------------------------------------------------------------- laco principal
# Um cliente por vez, sem travar: o navegador abre conexoes "de reserva" que nao mandam nada,
# entao cada conexao so e atendida quando o pedido inteiro chegou.
$clientes = New-Object System.Collections.ArrayList
$esperando = New-Object System.Collections.ArrayList  # GETs com espera=1 aguardando novidade
$tmp = New-Object byte[] 65536
while ($true) {
  $trabalhou = $false
  while ($ouvinte.Pending()) {
    $c = $ouvinte.AcceptTcpClient()
    $c.NoDelay = $true
    $c.SendTimeout = 20000
    [void]$clientes.Add(@{ c = $c; buf = (New-Object System.IO.MemoryStream); t = [DateTime]::UtcNow })
    $trabalhou = $true
  }
  foreach ($cl in @($clientes)) {
    $c = $cl.c; $fechar = $false
    try {
      $s = $c.GetStream()
      while ($c.Available -gt 0) {
        $n = $s.Read($tmp, 0, $tmp.Length)
        if ($n -le 0) { break }
        $cl.buf.Write($tmp, 0, $n); $trabalhou = $true
      }
      $p = $null
      if ($cl.buf.Length -gt 0) { $p = LerPedido $cl.buf.ToArray() }
      if ($p) {
        $r = $null
        if ($p.caminho.StartsWith("/api/")) { $r = Api $c $s $p.metodo $p.caminho $p.corpo }
        else { Arquivo $s $p.metodo $p.caminho $p.headers }
        if (@($r) -contains "esperar") {
          [void]$esperando.Add(@{ c = $c; p = $p; ate = [DateTime]::UtcNow.AddSeconds(20) })
          $clientes.Remove($cl)
          continue
        }
        $s.Flush()
        $fechar = $true
      } elseif ($cl.buf.Length -gt 300000 -or ([DateTime]::UtcNow - $cl.t).TotalSeconds -gt 15) {
        $fechar = $true
      } elseif ($c.Client.Poll(0, [System.Net.Sockets.SelectMode]::SelectRead) -and $c.Available -eq 0) {
        $fechar = $true  # o navegador desistiu da conexao
      }
    } catch {
      # o navegador cancelou o pedido (ex.: pulou para outro ponto da musica): segue em frente
      $fechar = $true
    }
    if ($fechar) {
      try { $c.Close() } catch { }
      $clientes.Remove($cl)
    }
  }
  foreach ($e in @($esperando)) {
    $c = $e.c; $fechar = $false
    try {
      if ($c.Client.Poll(0, [System.Net.Sockets.SelectMode]::SelectRead) -and $c.Available -eq 0) {
        $fechar = $true  # o navegador desistiu de esperar
      } else {
        $s = $c.GetStream()
        $r = Api $c $s $e.p.metodo $e.p.caminho $e.p.corpo ([DateTime]::UtcNow -lt $e.ate)
        if (-not (@($r) -contains "esperar")) { $s.Flush(); $fechar = $true; $trabalhou = $true }
      }
    } catch { $fechar = $true }
    if ($fechar) {
      try { $c.Close() } catch { }
      $esperando.Remove($e)
    }
  }
  if (-not $trabalhou) { Start-Sleep -Milliseconds 8 }
}
