#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker run --rm -i --cap-drop ALL --network none --security-opt no-new-privileges \
  --pids-limit 128 --memory 1g --memory-swap 1g --cpus 1 --user tex \
  --tmpfs /compile:rw,mode=1777 -w /compile --entrypoint /bin/sh \
  ghcr.io/ayaka-notes/texlive-basic@sha256:54997398b8171e3210ba3ede09fc471db32619c24d2d94b1f09ca1bccbe4eb79 -es <<'SH'
test "$(id -u)" -ne 0
test ! -S /var/run/docker.sock
test ! -e /sys/class/net/eth0
cat > main.tex <<'TEX'
\documentclass{article}
\begin{document}
Isolated smoke test. $1+1=2$
\end{document}
TEX
latexmk -pdf -latexoption=-no-shell-escape -halt-on-error main.tex >/tmp/latex.log
test -s main.pdf
head -c 5 main.pdf
echo
SH
