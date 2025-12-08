#!/usr/bin/env bash
set -euo pipefail

# Simple sqlite backup script for hcw_yao.
# You can symlink or copy this file to /usr/local/bin if you want it globally available.

PROJECT_DIR="/Users/dm/code/hcw_yao"
DB_PATH="${PROJECT_DIR}/db/yao.db"
BACKUP_DIR="/Users/dm/code/hcw_yao_backup"
TIMESTAMP="$(date +'%Y%m%d_%H%M%S')"

mkdir -p "${BACKUP_DIR}"

sqlite3 "${DB_PATH}" ".backup '${BACKUP_DIR}/hcw_${TIMESTAMP}.db'"

echo "Backup created: ${BACKUP_DIR}/hcw_${TIMESTAMP}.db"

