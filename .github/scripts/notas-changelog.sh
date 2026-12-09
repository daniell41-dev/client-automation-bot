#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
# T-228: saca de CHANGELOG.md la sección de una versión, lista para ser el
# texto de la Release en GitHub. La usa .github/workflows/release.yml.
#
#   bash .github/scripts/notas-changelog.sh 1.31.0 [CHANGELOG.md]
#
# Vive en un archivo aparte (y no dentro del workflow) para poder probarla en
# local contra el CHANGELOG real antes de que corra en un merge a main.
# ═══════════════════════════════════════════════════════════════════════════
set -euo pipefail

version="${1:?Falta la versión (ej. 1.31.0)}"
archivo="${2:-CHANGELOG.md}"

if [ ! -f "$archivo" ]; then
  echo "No existe $archivo" >&2
  exit 1
fi

# Se compara el encabezado con el corchete de cierre incluido ("## [1.3.0]")
# para que la 1.3.0 no se confunda con la 1.3.0-beta ni la 1.3.0 con la 1.30.0.
# Los "### Sección" suben a "## ": en la Release no hay un "## [versión]" arriba
# (el título ya es la versión), y así queda igual que las releases que se
# publicaban a mano. Las líneas "[1.0.0]: https://…" del final del archivo son
# referencias de enlaces del CHANGELOG, no notas: se saltan.
notas="$(awk -v v="$version" '
  BEGIN { encabezado = "## [" v "]" }
  index($0, encabezado) == 1 { dentro = 1; next }
  dentro && /^## / { exit }
  dentro && /^\[[^]]+\]: / { next }
  dentro { sub(/^### /, "## "); print }
' "$archivo" | sed -e '/[^[:space:]]/,$!d')"

# Una sección vacía casi siempre es un PR de versión a medias (se subió el
# número en package.json pero no se escribió el CHANGELOG): mejor frenar que
# publicar una Release en blanco.
if [ -z "${notas//[[:space:]]/}" ]; then
  echo "CHANGELOG.md no tiene una sección \"## [$version]\" con contenido" >&2
  exit 1
fi

printf '%s\n' "$notas"
