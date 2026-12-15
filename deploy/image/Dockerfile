FROM ghcr.io/ayaka-notes/overleaf-pro:6.3.4@sha256:83eb25c091b9ddd8f7a8bd8d60ee96163e294d9467626d1097ff7913637ea2a8
COPY queue.mjs /overleaf/services/clsi/app/js/queue.mjs
COPY patch.mjs /tmp/apply-lab-guard.mjs
RUN cd /overleaf/services/clsi/app/js && NODE_OPTIONS='' node /tmp/apply-lab-guard.mjs && node --check CompileManager.js && node --check CommandRunner.js
