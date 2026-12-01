#!/usr/bin/env bash
set -euo pipefail

# Script de déploiement exécuté sur la VM Amazon EC2
# Usage :
#   ./deploy.sh sha-a1b2c3d      -> déploie le tag demandé
#   ./deploy.sh --rollback       -> redéploie le tag sauvegardé dans .previous_tag

ARG="${1:?Usage: $0 <sha-xxxxxxx|--rollback>}"
APP_DIR="${APP_DIR:-$HOME/todo-app}"
GHCR_OWNER="${GHCR_OWNER:-zinebni}"
IMAGE_NAME="${IMAGE_NAME:-todo-cicd-exam}"

cd "${APP_DIR}"

# Gestion du rollback vers le tag précédent
if [ "${ARG}" = "--rollback" ]; then
  if [ ! -s .previous_tag ]; then
    echo "ERREUR : Aucun tag précédent trouvé dans ${APP_DIR}/.previous_tag." >&2
    exit 1
  fi
  TAG="$(tr -d '[:space:]' < .previous_tag)"
  echo ">>> Rollback demandé vers le tag précédent : ${TAG}"
else
  TAG="${ARG}"
fi

# Validation stricte du format du tag
if [[ ! "${TAG}" =~ ^sha-[0-9a-f]{7}$ ]]; then
  echo "ERREUR : Tag invalide '${TAG}' (format attendu : sha-xxxxxxx)." >&2
  exit 1
fi

FULL_IMAGE="ghcr.io/${GHCR_OWNER}/${IMAGE_NAME}:${TAG}"

# 1. Télécharger l'image AVANT de modifier .env (évite de corrompre .env si le tag n'existe pas)
echo ">>> Téléchargement de l'image ${FULL_IMAGE}"
docker pull "${FULL_IMAGE}"

# 2. Sauvegarder le tag actuel dans .previous_tag uniquement s'il diffère du nouveau tag
if [ -f .env ]; then
  OLD_TAG="$(grep '^TAG=' .env | cut -d= -f2 | tr -d '[:space:]' || true)"
  if [ -n "${OLD_TAG}" ] && [ "${OLD_TAG}" != "${TAG}" ]; then
    echo "${OLD_TAG}" > .previous_tag
  fi
fi

# 3. Écrire le fichier .env lu automatiquement par docker-compose.yml
cat > .env <<EOF
GHCR_OWNER=${GHCR_OWNER}
IMAGE_NAME=${IMAGE_NAME}
TAG=${TAG}
EOF

# 4. Redémarrer le conteneur avec la nouvelle image et nettoyer les images orphelines
echo ">>> Démarrage du conteneur (${FULL_IMAGE})"
docker compose up -d --remove-orphans
docker image prune -f >/dev/null || true

echo ">>> État du conteneur :"
docker compose ps
echo ">>> Déploiement terminé : ${TAG}"
