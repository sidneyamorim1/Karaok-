# Karaokê: o que o Claude do Mac precisa conferir

Este arquivo é para o Claude Code que vai trabalhar **no Mac**. Foi deixado pelo Claude do Windows em 15/12/2026.
O usuário fala português do Brasil e não é programador: explique em linguagem simples.
Quando terminar tudo, pode apagar este arquivo (com a autorização do usuário).

## O que mudou no Windows (branch `main`)

| Commit | O que fez | Afeta o Mac? |
|---|---|---|
| `178e424` | O app do Windows tenta sozinho cada microfone e vários formatos. `pontuacao.js`: a resposta `"nenhum"` vira `NotFoundError`. | Sim, `pontuacao.js` |
| `cd48738` | Resposta `"bloqueado"` (antivírus). `pontuacao.js` guarda `motivo` no erro, e `app.js` mostra o aviso do antivírus quando `e.motivo === "bloqueado"`. | Sim, `pontuacao.js` e `app.js` |
| `5023882` | O som do microfone vai para todas as janelas com a pontuação ligada. | Não (só `windows\Programa.cs`) |

O Mac nunca manda `"nenhum"` nem `"bloqueado"`, então as mudanças da página não mudam nada no comportamento do Mac.

## Tarefa 1: levar a página nova para o app do Mac

1. Traga `pontuacao.js` e `app.js` do `main` para as pastas `player/` e `biblioteca/`, como de costume.
2. Remonte o app do Mac.
3. Teste a pontuação: ligar, cantar uma música inteira, ver a nota. Confira que não aparece erro no console.

## Tarefa 2: conferir se o Mac tem o defeito do "microfone travado"

No Windows o defeito era este: o app guardava **uma única janela dona** do microfone e mandava o som
(`PontuacaoKaraoke.__amostras(...)`) **só para a última janela que mandou `mic:ligar`**. Com a janela principal
e o telão abertos, as duas pedem o microfone. A que tocava a música às vezes não era a última, ficava "ligada"
recebendo silêncio, e a nota dizia "Não ouvi ninguém cantando". No `mic.log` isso aparecia assim: o app
registrava nível de som (`rms=0.04`), mas a página registrava `leitura {"rms":0,...}`.

Confira no código nativo do Mac:
- Para quem vão as amostras? Só para a janela que mandou o último `mic:ligar`, ou para todas que ligaram?
- Um `mic:ligar` vindo da segunda janela desliga o microfone da primeira?
- Um `mic:desligar` de uma janela desliga o microfone que a outra ainda usa?
- Se a entrega de uma amostra ficar pendente (página recarregando), as próximas param para sempre?

Como foi corrigido no Windows (`windows/Programa.cs`, `TratarMic`, `PararDeOuvir`, `Entregar`):
- uma lista de janelas que ouvem; `mic:ligar` acrescenta a janela e só abre ou troca o microfone se ele estiver
  fechado ou se o microfone escolhido for outro;
- as amostras vão para **todas** as janelas da lista;
- `mic:desligar` (e o fechamento do telão) tira a janela da lista; o microfone só fecha quando a lista fica vazia;
- uma entrega por vez em cada janela, mas uma entrega presa há mais de 1 s não bloqueia as seguintes.

Para testar: abra o telão, ligue a pontuação, cante duas ou três músicas seguidas e confira que a nota sai e
que o log não mostra a página lendo `rms 0` enquanto o app mede som.

## Regras

- Não quebre o caminho do Windows na página (`window.chrome.webview`).
- **Antes de dar push no `main`, mostre ao usuário o diagnóstico e a correção e pergunte se pode enviar.**
  O push gera um instalador novo do Windows para todos.
- Commits: mensagem em português, terminando com a linha
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Para saber (não precisa fazer nada no Mac)

No Windows, o erro "Não consegui usar o microfone" era o antivírus **Kaspersky Endpoint Security**
(componente "Prevenção de Intrusão do Host"). Ele bloqueia o microfone de programas sem assinatura, mesmo com o
Karaokê no grupo "Confiável". Com esse componente desligado, tudo funciona. A saída de longo prazo em estudo é
assinar o app do Windows.
