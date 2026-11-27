#!/usr/bin/env sh
# Sauvegarde cohérente à chaud de la base SQLite (compatible WAL) : VACUUM INTO.
# Usage (hôte) : ./scripts/backup-db.sh  →  ./data/backups/fuelme-AAAAMMJJ-HHMM.db
set -eu
STAMP=$(date +%Y%m%d-%H%M)
docker compose exec -T fuelme node -e "
const D=require('better-sqlite3');
require('fs').mkdirSync('/data/backups',{recursive:true});
new D(process.env.DATABASE_PATH,{readonly:true}).exec(\"VACUUM INTO '/data/backups/fuelme-${STAMP}.db'\");
console.log('Sauvegarde : data/backups/fuelme-${STAMP}.db');
"
