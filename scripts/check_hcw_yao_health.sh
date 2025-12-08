#!/usr/bin/env bash
set -euo pipefail

# Simple health check script for hcw_yao.
# Uses the existing version endpoint:
#   http://127.0.0.1:5099/api/v1/system/util/version

URL="http://127.0.0.1:5099/api/v1/system/util/version"

if curl -fsS "${URL}" > /dev/null; then
  echo "hcw_yao is healthy"
  exit 0
else
  echo "hcw_yao health check FAILED"
  exit 1
fi

