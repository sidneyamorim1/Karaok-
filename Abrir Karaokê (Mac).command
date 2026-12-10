#!/bin/bash
# Abre o Karaokê no navegador por um endereço local (http://localhost),
# para as músicas do YouTube tocarem dentro do player. Deixe esta janela aberta enquanto usa.
cd "$(dirname "$0")" || exit 1

# python3 de verdade (no Mac sem as ferramentas de desenvolvedor, /usr/bin/python3 só pede para instalar)
PY=""
for c in /opt/homebrew/bin/python3 /usr/local/bin/python3 /Library/Frameworks/Python.framework/Versions/Current/bin/python3; do
  [ -x "$c" ] && PY="$c" && break
done
if [ -z "$PY" ] && xcode-select -p >/dev/null 2>&1 && [ -x /usr/bin/python3 ]; then PY=/usr/bin/python3; fi

if [ -z "$PY" ]; then
  echo "Este Mac não tem Python 3, que o atalho usa para abrir o Karaokê."
  echo "Abrindo o player direto do arquivo: as músicas convertidas funcionam,"
  echo "mas as do YouTube só abrem no próprio YouTube."
  echo "Para instalar o Python: https://www.python.org/downloads/"
  open "index.html"
  read -r -p "Enter para fechar"
  exit 0
fi
exec "$PY" servidor/servidor.py
