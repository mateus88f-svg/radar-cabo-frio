#!/usr/bin/env bash
# Grava as mudanças em data/ no repositório. Se outro job gravou antes, refaz em cima (até 5 vezes).
set -u
msg="${1:-dados atualizados}"
git config user.name "radar-cabo-frio[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -A data
if git diff --cached --quiet; then echo "Nada mudou."; exit 0; fi
git commit -q -m "$msg"
for i in 1 2 3 4 5; do
  if git push -q; then echo "Gravado."; exit 0; fi
  echo "Push recusado (tentativa $i); atualizando e tentando de novo…"
  # Em conflito no mesmo arquivo, vale a versão deste job
  git pull -q --rebase -X theirs || git rebase --abort
  sleep $((i * 3))
done
echo "Não consegui gravar depois de 5 tentativas." >&2
exit 1
