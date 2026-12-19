#!/usr/bin/env bash
set -euo pipefail
cd "$RUNNER_TEMP"
curl --proto '=https' -fsS --retry 3 https://registry.npmjs.org/npm/-/npm-11.21.2.tgz -o npm.tgz
test "$(openssl dgst -sha512 -binary npm.tgz | openssl base64 -A)" = '7HPApk+AflMUavSseL1Pm6CnYqMIHk53x+KmuhqmTDqPkjPMgxIpTPcTqsE91EKNw4gFBJV9fnXiSdGm1DXq9A=='
npm install --global --offline --ignore-scripts --no-audit --no-fund ./npm.tgz
hash -r
test "$(npm --version)" = 11.21.2

if [[ -z $OWNER ]]; then exit 0; fi
cd "$GITHUB_WORKSPACE"
owners=("packages/$OWNER")
if [[ $OWNER == all ]]; then owners=(packages/*); fi
for owner in "${owners[@]}"; do (
  cd "$owner"
  if test -f yarn.lock; then
    corepack enable
    yarn install --immutable --mode=skip-build
  else
    npm ci --ignore-scripts --engine-strict --strict-peer-deps
  fi
  if [[ $PWD == */tree-spec-editor && $(node -p 'process.versions.node.split(".")[0]') == 24 ]]; then
    npm ci --prefix showcase --ignore-scripts --strict-peer-deps --engine-strict
  fi
); done
