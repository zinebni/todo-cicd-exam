# TaskFlow — Mini-projet DevOps CI/CD (GitHub Actions, GHCR & Amazon EC2)

Application web de gestion de tâches (**Node.js 20 / Express** + **React 18 / Vite**) conçue dans le cadre d'un examen DevOps en binôme. L'objectif principal est de démontrer une chaîne **CI/CD complète, traçable et reproductible** : contrôle qualité (lint + tests), construction d'une image Docker multi-stage versionnée dans **GHCR**, déploiement manuel contrôlé sur **Amazon EC2**, et vérification automatique de la santé et de la version en service.

---

## 1. Architecture & Structure du monorepo

En production, **un seul conteneur Docker** embarque le backend Express (port `3000`, exposé sur le port `80` de la VM EC2) qui sert à la fois :
- l'API REST sous `/api/*` (stockage en mémoire),
- les fichiers statiques du build React (`backend/public/`) avec fallback SPA vers `index.html`.

```text
.
├── backend/                     # API Express (Node 20), Jest + Supertest, ESLint flat
│   ├── eslint.config.js
│   ├── package.json
│   ├── src/
│   │   ├── app.js               # Configuration Express exportée (sans listen)
│   │   └── server.js            # Démarrage du serveur HTTP (PORT, défaut 3000)
│   └── tests/
│       └── app.test.js          # Tests API (health, version, CRUD, erreurs 400/404)
├── frontend/                    # React 18 + Vite, Vitest + RTL, ESLint flat
│   ├── eslint.config.js
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js           # Proxy /api -> http://localhost:3000 + config Vitest
│   └── src/
│       ├── api.js               # Client fetch léger
│       ├── App.jsx              # Layout principal + thème clair/sombre mémorisé
│       ├── main.jsx
│       ├── components/          # StatusBanner, TodoForm, FilterBar, TodoList, TodoItem
│       ├── hooks/useTodos.js    # État, filtres, recherche et mutations CRUD
│       ├── styles/index.css     # Design moderne (CSS variables + animations)
│       ├── test/setup.js
│       └── __tests__/App.test.jsx
├── .github/workflows/
│   ├── ci.yml                   # Lint, tests, build-check, puis publication GHCR (main)
│   └── deploy.yml               # Déploiement manuel (workflow_dispatch) sur EC2
├── scripts/
│   ├── deploy.sh                # Script exécuté sur EC2 (pull, .env, .previous_tag, up -d)
│   └── verify.sh                # Vérifie /api/health (10×5s) puis /api/version == tag
├── Dockerfile                   # Multi-stage node:20-alpine, non-root, HEALTHCHECK
├── .dockerignore
├── docker-compose.yml           # Configuration d'exécution sur la VM EC2 (port 80:3000)
└── README.md
```

---

## 2. Schéma du pipeline CI/CD

```text
   Développeur (git push sur dev ou main)
                     │
                     ▼
   ┌──────────────────────────────────────────────────────────┐
   │                Workflow CI (.github/workflows/ci.yml)    │
   │                                                          │
   │   ┌────────────┐ ┌──────────────┐ ┌───────────────┐ ┌───────────┐
   │   │    lint    │ │ test-backend │ │ test-frontend │ │build-check│
   │   │ (ESLint +  │ │ (Jest +      │ │ (Vitest +     │ │(Vite      │
   │   │  Prettier) │ │  Supertest)  │ │  RTL mocké)   │ │ build)    │
   │   └─────┬──────┘ └──────┬───────┘ └───────┬───────┘ └─────┬─────┘
   │         └───────────────┴────────┬────────┴───────────────┘
   │                                  ▼
   │               [Uniquement si branche == main ET tous verts]
   │                                  │
   │                                  ▼
   │                      ┌───────────────────────┐
   │                      │        publish        │
   │                      │ Build multi-stage +   │
   │                      │ Push ghcr.io/...:sha- │
   │                      └───────────┬───────────┘
   └──────────────────────────────────┼───────────────────────┘
                                      │
                                      ▼
                     ┌─────────────────────────────────┐
                     │  GitHub Container Registry      │
                     │  ghcr.io/<owner>/<repo>:sha-xxx │
                     └────────────────┬────────────────┘
                                      │ (Déclenchement MANUEL indépendant)
                                      ▼
   ┌──────────────────────────────────────────────────────────┐
   │       Workflow Déploiement (.github/workflows/deploy.yml)│
   │            on: workflow_dispatch (input: tag)            │
   │     concurrency: deploy-ec2-production (non annulé)      │
   │                                                          │
   │  1. Validation regex du tag (^sha-[0-9a-f]{7}$)          │
   │  2. SSH sécurisé (clé chmod 600 + ssh-keyscan)           │
   │  3. docker login GHCR + scp docker-compose.yml & deploy.sh│
   │  4. ~/todo-app/deploy.sh <tag> (.env, .previous_tag, up) │
   │  5. scripts/verify.sh -> /api/health + /api/version      │
   │  6. Rapport dans GITHUB_STEP_SUMMARY                     │
   └──────────────────────────────────┬───────────────────────┘
                                      ▼
                     ┌─────────────────────────────────┐
                     │   Amazon EC2 (Ubuntu 22.04)     │
                     │   http://<EC2_HOST> (port 80)   │
                     └─────────────────────────────────┘
```

---

## 3. Choix techniques DevOps

### Pourquoi le tag `sha-<7 caractères>` et pas `latest` ?
- **Immutabilité et traçabilité** : chaque image est liée de manière univoque à un commit Git précis (`sha-a1b2c3d`).
- **Rollback immédiat** : pour revenir à la version précédente, il suffit de relancer `deploy.yml` avec l'ancien tag `sha-...`.
- **Évite l'ambiguïté de `latest`** : avec `latest`, on ne sait jamais quelle version tourne réellement en production, et le cache Docker peut masquer un changement.

### Concurrency dans `deploy.yml`
```yaml
concurrency:
  group: deploy-ec2-production
  cancel-in-progress: false
```
- Deux membres du binôme ne peuvent pas déployer **en même temps** sur la même VM EC2 (ce qui corromprait `docker compose up`).
- `cancel-in-progress: false` garantit qu'un déploiement en cours n'est **jamais interrompu brutalement** ; le second attend son tour proprement.

### Secrets GitHub (`Settings > Secrets and variables > Actions`)

| Secret | Rôle | Exemple / Remplacement |
| --- | --- | --- |
| `EC2_HOST` | Adresse IP publique (ou DNS) de la VM EC2 | `<REMPLACER_PAR_IP_PUBLIQUE_EC2>` |
| `EC2_USER` | Utilisateur SSH sur Ubuntu EC2 | `ubuntu` |
| `EC2_SSH_KEY` | Contenu complet de la clé privée `.pem` | `-----BEGIN RSA PRIVATE KEY-----...` |
| `GHCR_USER` | Nom d'utilisateur GitHub pour `docker login` | `<REMPLACER_PAR_VOTRE_USERNAME_GITHUB>` |
| `GHCR_TOKEN` | Personal Access Token (classic) avec scope `read:packages` | `ghp_...` |

> Aucun secret n'est jamais écrit en clair dans le code ni affiché dans les logs (le token GHCR est transmis via `--password-stdin`).

---

## 4. Lancement en local

### Mode développement (2 terminaux, avec rechargement à chaud)

```bash
# Terminal 1 — Backend (http://localhost:3000)
cd backend
npm ci
npm run dev

# Terminal 2 — Frontend (http://localhost:5173, proxy /api -> :3000)
cd frontend
npm ci
npm run dev
```

### Vérifications locales (Lint, Formatage, Tests)

```bash
# Backend
cd backend
npm run lint
npm run format:check
npm run test:ci

# Frontend
cd frontend
npm run lint
npm run format:check
npm run test:ci
npm run build
```

### Lancement en local avec Docker (conteneur unique de production)

```bash
# 1. Construire l'image en injectant des métadonnées locales
docker build \
  --build-arg GIT_SHA=$(git rev-parse HEAD) \
  --build-arg APP_VERSION=sha-$(git rev-parse --short=7 HEAD) \
  --build-arg BUILD_TIME=$(date -u +"%Y-%m-%dT%H:%M:%SZ") \
  --build-arg VITE_GITHUB_REPO_URL=https://github.com/<REMPLACER_PAR_OWNER>/<REMPLACER_PAR_REPO> \
  -t todo-devops:local .

# 2. Démarrer le conteneur sur http://localhost:3000
docker run --rm -p 3000:3000 --name todo-local todo-devops:local

# 3. Vérifier les endpoints
curl http://localhost:3000/api/health
curl http://localhost:3000/api/version
```

---

## 5. Préparation de l'instance Amazon EC2

1. **Créer l'instance EC2** :
   - AMI : **Ubuntu Server 22.04 LTS (HVM)**
   - Type : `t2.micro` ou `t3.micro` (éligible Free Tier)
   - Paire de clés : créer et télécharger `<REMPLACER_PAR_NOM_CLE>.pem`
   - Groupe de sécurité (Inbound rules) :
     - **HTTP (TCP 80)** : `0.0.0.0/0` (application accessible depuis le navigateur)
     - **SSH (TCP 22)** : limité à **Mon IP** (`<REMPLACER_PAR_VOTRE_IP>/32`) pour l'administration quotidienne.
       > **Important pour GitHub Actions** : les runners `ubuntu-latest` se connectent depuis des IP publiques GitHub. Pensez à ouvrir temporairement le port 22 pendant l'exécution du workflow `deploy.yml` (ou à utiliser une règle temporaire), puis à le restreindre à nouveau sur votre IP.

2. **Installer Docker et le plugin Docker Compose sur la VM** :
```bash
chmod 400 <REMPLACER_PAR_NOM_CLE>.pem
ssh -i <REMPLACER_PAR_NOM_CLE>.pem ubuntu@<REMPLACER_PAR_IP_PUBLIQUE_EC2>

# Sur la VM EC2 :
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin

# Autoriser l'utilisateur ubuntu à lancer Docker sans sudo
sudo usermod -aG docker $USER
newgrp docker

# Créer le dossier de déploiement et vérifier l'installation
mkdir -p ~/todo-app
docker --version
docker compose version
```

3. **Récupérer et configurer les 5 secrets GitHub** :

   - **`EC2_HOST`** :
     - Console AWS → **EC2 → Instances** → sélectionner l'instance Ubuntu (*Running*) → onglet **Details** → copier **Public IPv4 address** (ex. `13.38.45.67`, sans `http://`).
     - *Note* : sans Elastic IP, l'IP publique change si l'instance est arrêtée puis redémarrée ; penser à mettre le secret à jour le cas échéant.

   - **`EC2_USER`** :
     - Pour Ubuntu 22.04 sur AWS, la valeur est toujours : `ubuntu`.

   - **`EC2_SSH_KEY`** :
     - Contenu complet du fichier `.pem` téléchargé lors de la création de la paire de clés, **y compris** les lignes `-----BEGIN ... PRIVATE KEY-----` et `-----END ... PRIVATE KEY-----`.
     - Sur Windows (PowerShell), pour copier la clé proprement dans le presse-papiers :
       ```powershell
       Get-Content -Raw .\<REMPLACER_PAR_NOM_CLE>.pem | Set-Clipboard
       ```

   - **`GHCR_USER`** :
     - Votre nom d'utilisateur GitHub (en minuscules), celui visible dans `https://github.com/<VOTRE_USERNAME>`.

   - **`GHCR_TOKEN`** :
     - Sur GitHub : photo de profil (en haut à droite) → **Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token (classic)**.
     - Nom (Note) : `ec2-ghcr-read`, expiration : `30 days`, cocher **uniquement le scope `read:packages`**.
     - Cliquer sur **Generate token** et copier immédiatement le token (`ghp_...`).

   - **Ajouter les secrets sur le dépôt** :
     - Ouvrir le dépôt GitHub → **Settings → Secrets and variables → Actions → New repository secret**.
     - Créer les 5 secrets avec les noms exacts : `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY`, `GHCR_USER`, `GHCR_TOKEN`.
     - Après la première exécution réussie de `ci.yml` sur `main`, vérifier dans l'onglet **Packages** du dépôt que le package est bien lié au repository (accès en lecture autorisé pour `GHCR_USER`).

---

## 6. Déploiement manuel et preuve de version

1. Dans GitHub → **Actions** → **CI & Publication GHCR**, récupérer le tag généré dans le résumé (ex. `sha-a1b2c3d`).
2. Aller dans **Actions** → **Déploiement Manuel EC2** → **Run workflow**.
3. Saisir le tag exact (ex. `sha-a1b2c3d`) et cliquer sur **Run workflow**.
4. Une fois terminé :
   - Consulter le **Summary** du workflow (`GITHUB_STEP_SUMMARY`) : statut HTTP `200`, JSON `/api/version`, image en service.
   - Ouvrir `http://<REMPLACER_PAR_IP_PUBLIQUE_EC2>` : le bandeau **Statut du déploiement** affiche la pastille verte **API en ligne**, la version et le SHA court identique au tag déployé.
   - Vérifier directement les endpoints JSON :
     - `http://<REMPLACER_PAR_IP_PUBLIQUE_EC2>/api/health`
     - `http://<REMPLACER_PAR_IP_PUBLIQUE_EC2>/api/version`

### Rollback rapide sur EC2
`scripts/deploy.sh` sauvegarde automatiquement le tag précédemment en service dans `~/todo-app/.previous_tag`. En cas de besoin, deux options :
- **Via GitHub Actions** (recommandé) : relancer **Déploiement Manuel EC2** avec l'ancien tag `sha-...`.
- **Directement en SSH sur EC2** :
  ```bash
  ~/todo-app/deploy.sh --rollback
  ```

---

## 7. Scénario de démonstration (Examen)

### Tests rapides de blocage du pipeline (démo d'échec)
- **Casser un test backend en 1 ligne** : dans `backend/tests/app.test.js` (ligne 23), remplacer `expect(res.body.status).toBe('ok');` par `expect(res.body.status).toBe('ko');`. Le job `test-backend` échoue → `publish` passe en **Skipped**.
- **Provoquer une erreur de lint en 1 ligne** : dans `backend/src/app.js` (ou `frontend/src/App.jsx`), ajouter `const variableInutilisee = 42;`. Le job `lint` échoue (`no-unused-vars`) → `publish` passe en **Skipped**.

### Déroulé complet
1. Push sur `main` → `lint`, `test-backend`, `test-frontend`, `build-check` verts → `publish` publie `sha-<TAG_1>` dans GHCR.
2. Casser le test `GET /api/health` sur `main` et pusher → montrer que `test-backend` échoue et que `publish` est **Skipped**.
3. (Bonus) Provoquer l'erreur ESLint `no-unused-vars` → montrer que `lint` échoue et bloque également `publish`.
4. Corriger le code et pusher → nouveau tag `sha-<TAG_2>` publié dans GHCR.
5. Lancer **Déploiement Manuel EC2** avec le **premier tag** `sha-<TAG_1>` pour prouver qu'on choisit précisément la version déployée (et même déployer ensuite `sha-<TAG_2>` pour illustrer une montée de version / rollback).
6. Ouvrir l'application sur `http://<EC2_HOST>` + `/api/health` + `/api/version` et confirmer la correspondance exacte du SHA.
