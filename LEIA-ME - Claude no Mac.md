# Karaokê: músicas novas para buscar no YouTube (com letra)

Este arquivo é para o Claude Code que vai trabalhar **no Mac**. Foi deixado pelo Claude do Windows em 17/12/2026.
O usuário fala português do Brasil e não é programador: explique em linguagem simples.
Quando terminar tudo, pode apagar este arquivo (com a autorização do usuário).

## O que mudou (branch `main`)

O usuário pediu 132 músicas novas. Elas já estão em `_estado/repertorio_completo.csv` (números 1150 a 1281)
e em `_estado/youtube.csv` com a situação `pendente`:

| Commit | Músicas |
|---|---|
| `d2ee2d1` + `c79526a` | 15: Armandinho, Tribo de Jah, Natiruts |
| `5efac69` | 71: reggae internacional (Bob Marley, UB40, Jimmy Cliff, Shaggy…), reggae nacional (Cidade Negra, Edson Gomes, Maneva…), brega (Amado Batista, Waldick Soriano, Fernando Mendes…) e forró das antigas / risca-faca (Mastruz com Leite, Limão com Mel, Jackson do Pandeiro…) |
| `7a60bd2` | 8: Arriba Saia (banda de forró) |
| `9c3dc38` + seguinte | 38 sertanejo: Bruno & Marrone, João Bosco & Vinícius, Rio Negro & Solimões, Chitãozinho & Xororó (as últimas 23 tiradas das "mais tocadas" do letras.com.br) |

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
4. Os nomes das músicas foram escritos de memória (exceto Arriba Saia, tirados do Letras). Se um nome
   estiver errado e a música certa for óbvia, corrija o nome nos dois CSVs.
