# Karaokê: músicas novas para buscar no YouTube (com letra)

Este arquivo é para o Claude Code que vai trabalhar **no Mac**. Foi deixado pelo Claude do Windows em 17/12/2026.
O usuário fala português do Brasil e não é programador: explique em linguagem simples.
Quando terminar tudo, pode apagar este arquivo (com a autorização do usuário).

## O que mudou (branch `main`)

O usuário pediu 180 músicas novas. Elas já estão em `_estado/repertorio_completo.csv` (números 1150 a 1329)
e em `_estado/youtube.csv` com a situação `pendente`:

| Commit | Músicas |
|---|---|
| `d2ee2d1` + `c79526a` | 15: Armandinho, Tribo de Jah, Natiruts |
| `5efac69` | 71: reggae internacional (Bob Marley, UB40, Jimmy Cliff, Shaggy…), reggae nacional (Cidade Negra, Edson Gomes, Maneva…), brega (Amado Batista, Waldick Soriano, Fernando Mendes…) e forró das antigas / risca-faca (Mastruz com Leite, Limão com Mel, Jackson do Pandeiro…) |
| `7a60bd2` | 8: Arriba Saia (banda de forró) |
| `9c3dc38` + seguinte | 38 sertanejo: Bruno & Marrone, João Bosco & Vinícius, Rio Negro & Solimões, Chitãozinho & Xororó (as últimas 23 tiradas das "mais tocadas" do letras.com.br) |
| `438bdb2` | 9: Mamonas Assassinas (veja a Tarefa 2) |
| `bf7013c` | 10: Cezar & Paulinho (Morto de Saudade Sua, Noite Maravilhosa…), em Sertanejo |
| `d41ba30` | 16: Leonardo, Leandro & Leonardo, Zezé Di Camargo & Luciano, em Sertanejo |
| (seguinte) | 13: Gusttavo Lima, Henrique & Juliano, em Sertanejo |

Gêneros: reggae internacional em **Internacional**; reggae nacional e brega em **POP** (como Cidade Negra e
Reginaldo Rossi já estavam); forró em **Forró e Axé**; as duplas em **Sertanejo**.

## Tarefa: buscar as pendentes no YouTube

1. Rode a busca das músicas pendentes, como de costume, e publique o `youtube.js` novo (o app do Windows
   baixa a lista sozinho ao abrir).
2. **O usuário quer todas com letra para cantar junto.** Escolha só vídeos de **karaokê com a letra na tela**
   (títulos como "Karaokê", "Karaoke Version", "Playback com letra"). Não aceite o clipe oficial, áudio
   oficial, ao vivo sem letra, nem "lyric video" com a voz do cantor por cima, se houver versão karaokê.
3. Se não houver versão karaokê com letra, marque `não achou` em vez de pegar outro vídeo, e conte ao
   usuário quais ficaram de fora.
4. **Qualidade:** prefira vídeo em HD (720p ou mais), com som limpo e letra grande e bem sincronizada, de
   canais caprichados como o Singer! Karaokê. Entre duas versões karaokê, fique com a de melhor imagem e som.
5. Os nomes das músicas foram escritos de memória (exceto Arriba Saia, tirados do Letras). Se um nome
   estiver errado e a música certa for óbvia, corrija o nome nos dois CSVs.

## Tarefa 0 (antes de tudo): levar a página nova para o app do Mac

O `app.js` e o `estilo.css` mudaram no Windows (testado lá na TV 1280x720). Traga do `main` para as pastas
`player/` e `biblioteca/`, como de costume:

| Commit | O que fez |
|---|---|
| `d2ee2d1` | Vídeo do YouTube ocupa o palco inteiro (barras flutuam por cima). Nota segue sozinha: 12 s com fila, 25 s sem, com contagem no botão |
| `380a280` | Barrinha do microfone fixa na tela 1 (dentro da barra de cima); sem a contagem de músicas no topo |
| `01acff0` | Palco com `overflow: clip` (não rola mais ao trocar de cantor) e tela da nota ajustada à altura da tela |

## Tarefa 2: Mamonas Assassinas com mais qualidade

O usuário reclamou da qualidade dos vídeos do Mamonas Assassinas. Além das 9 novas (pendentes), **troque o
vídeo** destas 4, que já estão `adicionada` no `youtube.csv`, por uma versão karaokê melhor (HD, som limpo,
letra legível), se existir:

| Música | Vídeo atual | Canal atual |
|---|---|---|
| Vira-Vira | `8OSRAbaD_3s` | Alysson Peña Karaokê² |
| Robocop Gay | `9QixvHLawwI` | Karaokê Club |
| Chopis Centis | `q6RUVVrUM_Y` | Karaokê Club |
| 1406 | `dTUDK3O_H5s` | Kante Karaokê |

"Pelados em Santos" (`_vvsLBBBP_U`, Singer! Karaokê) é a referência de qualidade; troque só se achar melhor.
Se nenhum vídeo for melhor que o atual, mantenha o atual (não deixe a música sumir do app).
