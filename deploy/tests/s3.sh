#!/usr/bin/env bash
# Synthetic files only. Isolated MinIO network; no ports, persistent services or cloud accounts.
set -euo pipefail
cd "$(dirname "$0")/.."

name="ayaka-test-$(openssl rand -hex 6)"
network=$(docker network create --internal "$name")
cleanup() {
  if [[ -n "${id:-}" ]]; then docker stop "$id" >/dev/null; fi
  docker network rm "$network" >/dev/null
  docker volume rm "$volume" >/dev/null
}
volume=$(docker volume create)
trap cleanup EXIT
export MINIO_ROOT_USER=labtest MINIO_ROOT_PASSWORD=$(openssl rand -hex 24)
export AWS_ACCESS_KEY_ID="$MINIO_ROOT_USER" AWS_SECRET_ACCESS_KEY="$MINIO_ROOT_PASSWORD"
export RESTIC_REPOSITORY=s3:http://storage:9000/lab/backup RESTIC_PASSWORD=$(openssl rand -hex 24)
id=$(docker run -d --rm --network "$network" --network-alias storage -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD \
  minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e server /data)
export MC_HOST_lab="http://$MINIO_ROOT_USER:$MINIO_ROOT_PASSWORD@storage:9000"
docker run --rm --network "$network" -e MC_HOST_lab minio/mc@sha256:a7fe349ef4bd8521fb8497f55c6042871b2ae640607cf99d9bede5e9bdf11727 mb lab/lab
fixture() {
  docker run --rm --network none -v "$volume:/fixture" --entrypoint sh \
    restic/restic@sha256:39d9072fb5651c80d75c7a811612eb60b4c06b32ffe87c2e9f3c7222e1797e76 -ec "$1"
}
fixture 'cd /fixture && mkdir -p state/editor/data state/mongo state/configdb state/redis restore secrets dump && echo synthetic | gzip >dump/sharelatex.archive.gz && echo sample >state/editor/data/main.tex && echo synthetic >secrets/lab.env'
run_restic() {
  docker run --rm --network "$network" -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY \
    -e RESTIC_REPOSITORY -e RESTIC_PASSWORD -v "$volume:/fixture" -w /fixture \
    restic/restic@sha256:39d9072fb5651c80d75c7a811612eb60b4c06b32ffe87c2e9f3c7222e1797e76 --no-cache "$@"
}
run_restic init
run_restic backup --host ayaka-lab --tag offline state/editor state/mongo state/configdb state/redis secrets/lab.env dump/sharelatex.archive.gz
run_restic check
run_restic restore latest --target /fixture/restore --verify
fixture 'cd /fixture && diff -r state restore/state && diff -r secrets restore/secrets && diff -r dump restore/dump'
echo "Synthetic S3 round trip passed."
