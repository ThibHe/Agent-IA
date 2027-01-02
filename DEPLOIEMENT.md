# Déploiement sécurisé du backend JARVIS sur Cloud Run

Service existant : `agent-ia-backend` — région `europe-west1`.
Scaling : 0 à 1 instance, facturation par requêtes (valeur par défaut de Cloud Run).
Les secrets viennent de **Google Secret Manager** ; aucun secret n'est écrit dans la commande de déploiement ni dans l'image.
Sur Cloud Run, le store Finary (client OAuth, jetons, date de synchronisation) est écrit dans **Firestore**, document `agentIa/finary`, chiffré en AES-256-GCM avec la clé `TOKEN_ENC_KEY`.
La connexion Google utilise `GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL` et `SESSION_SECRET` (voir section 3 bis).

## 0. Vérifier les quotas gratuits avant d'activer quoi que ce soit

| Service | Offre gratuite (vérifiée le 01/01/2027) | Remarque |
|---|---|---|
| Cloud Run | 2 M requêtes/mois, 180 000 vCPU-s, 360 000 Go-s, 1 Go sortant | facturation par requêtes ; une carte bancaire est requise |
| Secret Manager | 6 versions actives, 10 000 accès/mois | une carte bancaire est requise ; au-delà, facturation à l'usage |
| Gemini API | modèles gratuits listés dans AI Studio | les limites exactes sont sur `aistudio.google.com/rate-limit` |

Recommandation : créer une alerte de budget (0 €) avant le déploiement.
Ne rien activer si le quota gratuit ne te convient pas : dans ce cas, garde les variables d'environnement de Cloud Run (moins protégées) ou un backend local.

## 1. Activer Secret Manager (seulement après l'étape 0)

```bash
gcloud services enable secretmanager.googleapis.com --project <PROJET>
```

## 2. Activer Firestore et créer la base en europe-west1

```bash
gcloud services enable firestore.googleapis.com --project <PROJET>
# La localisation d'une base Firestore ne se change pas après création.
gcloud firestore databases create --location=europe-west1 --project <PROJET>
```

Le document utilisé est `agentIa/finary` (collection `agentIa`, document `finary`). Il est créé automatiquement au premier enregistrement.

## 3. Créer les secrets sans passer par l'historique du shell

```bash
# Jeton d'accès aléatoire (32 octets) — à recopier ensuite dans Paramètres > Connexion IA
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create Agent-IA-access-token --data-file=- --project <PROJET>

# Clé Gemini créée sur https://aistudio.google.com/apikey
printf '%s' '<CLE_GEMINI>' | gcloud secrets create Agent-IA-gemini-key --data-file=- --project <PROJET>

# Clé de chiffrement du store Finary (32 octets en hexadécimal)
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create Agent-IA-token-enc-key --data-file=- --project <PROJET>

# Secret de signature des jetons de session Google (32 octets minimum)
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create Agent-IA-session-secret --data-file=- --project <PROJET>
```

Pour ne pas laisser la clé dans l'historique, préfère une saisie interactive :
`read -rs CLE && printf '%s' "$CLE" | gcloud secrets create Agent-IA-gemini-key --data-file=- && unset CLE`

## 3 bis. Configurer la connexion Google

1. Dans Google Cloud Console → API et services → Identifiants → « Créer des identifiants » → « ID client OAuth » (type Application Web).
2. Ajoutez l'origine JavaScript autorisée `https://thibhe.github.io` (et `http://localhost:5173` pour le développement local).
3. Copiez l'identifiant client (il se termine par `.apps.googleusercontent.com`). Ce n'est pas un secret, mais ne le mettez pas en dur dans le dépôt : il passe par la variable `GOOGLE_CLIENT_ID`.
4. Définissez l'adresse Gmail autorisée dans `ALLOWED_EMAIL` (une seule adresse ; ne l'écrivez pas dans le dépôt).
5. `SESSION_SECRET` vient du secret `Agent-IA-session-secret` (32 octets minimum).

Si `GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL` ou `SESSION_SECRET` manque (ou si le secret fait moins de 32 octets), la connexion Google est désactivée et `/api/auth/config` renvoie un message clair. Les routes protégées restent fermées : `AGENT_IA_TOKEN` sert seulement d'accès de secours.

## 4. Autoriser le compte de service Cloud Run à lire les secrets et à utiliser Firestore

```bash
PROJECT_NUMBER=$(gcloud projects describe <PROJET> --format='value(projectNumber)')
SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
for SECRET in Agent-IA-access-token Agent-IA-gemini-key Agent-IA-token-enc-key Agent-IA-session-secret; do
  gcloud secrets add-iam-policy-binding "$SECRET" \
    --member="serviceAccount:${SA}" \
    --role="roles/secretmanager.secretAccessor" \
    --project <PROJET>
done

# Lecture et écriture du document Firestore agentIa/finary
gcloud projects add-iam-policy-binding <PROJET> \
  --member="serviceAccount:${SA}" \
  --role="roles/datastore.user"
```

## 5. Déployer `agent-ia-backend`

```bash
PROJECT_NUMBER=$(gcloud projects describe <PROJET> --format='value(projectNumber)')

gcloud run deploy agent-ia-backend \
  --source . \
  --project <PROJET> \
  --region europe-west1 \
  --allow-unauthenticated \
  --min-instances 0 --max-instances 1 \
  --update-secrets AGENT_IA_TOKEN=Agent-IA-access-token:1,GEMINI_API_KEY=Agent-IA-gemini-key:1,TOKEN_ENC_KEY=Agent-IA-token-enc-key:1,SESSION_SECRET=Agent-IA-session-secret:1 \
  --update-env-vars FINARY_BACKEND_URL=https://<URL-DU-SERVICE>,GOOGLE_CLIENT_ID=<ID-CLIENT-GOOGLE>,ALLOWED_EMAIL=<EMAIL-AUTORISE>
```

- `--update-secrets` et `--update-env-vars` modifient seulement les variables indiquées et conservent la configuration existante du service.
- `--allow-unauthenticated` est nécessaire : le navigateur sur GitHub Pages appelle le backend sans compte Google. L'accès aux données reste protégé par le jeton `AGENT_IA_TOKEN` (le secret Secret Manager s'appelle `Agent-IA-access-token`).
- Le nom de variable Cloud Run ne peut pas contenir de tiret (`AGENT-IA_TOKEN`) sans casser les shells POSIX : on monte donc le secret `Agent-IA-access-token` dans la variable `AGENT_IA_TOKEN`. Le backend accepte aussi `AGENT-IA_TOKEN` et l'ancien nom `JARVIS_TOKEN` en repli.
- `TOKEN_ENC_KEY` (secret `Agent-IA-token-enc-key`) doit contenir 32 octets en hexadécimal (64 caractères). Si elle manque ou est invalide, le backend refuse les routes Finary avec une erreur claire et n'écrit rien.
- Connexion Google : `GOOGLE_CLIENT_ID` (identifiant client OAuth Web), `ALLOWED_EMAIL` (seule adresse autorisée) et `SESSION_SECRET` (secret `Agent-IA-session-secret`, 32 octets minimum, pour signer les jetons de session valables 7 jours). Si l'une manque, la connexion Google est désactivée avec un message clair.
- `AGENT_IA_TOKEN` reste accepté comme accès de secours sur les routes protégées, en plus du jeton de session Google.
- Si des variables d'environnement contenant des secrets avaient déjà été posées sur le service, retire-les : `--remove-env-vars JARVIS_TOKEN,JARVIS-TOKEN,GEMINI_API_KEY` (remplacées par `--update-secrets`).
- Récupère l'URL : `gcloud run services describe agent-ia-backend --region europe-west1 --format='value(status.url)'`.
- Relance le déploiement avec `FINARY_BACKEND_URL=https://<URL-DU-SERVICE>` pour que le retour OAuth Finary soit correct.

## 6. Vérifier après déploiement

```bash
URL=https://<URL-DU-SERVICE>
curl -s -o /dev/null -w '%{http_code}\n' "$URL/health"                    # 200
curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/ai/models"            # 401
curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/finary/status"        # 401
curl -s "$URL/api/auth/config"                                             # enabled + clientId, publique
curl -s -H "Authorization: Bearer <JETON>" "$URL/api/ai/models"          # 200, liste de modèles gratuits
curl -s -X POST "$URL/api/ai/chat/completions" \
  -H "Authorization: Bearer <JETON>" -H "Content-Type: application/json" \
  -d '{"model":"gemini-3.5-flash-lite","messages":[{"role":"user","content":"Bonjour"}]}'  # vraie réponse Gemini (clé réelle)
```

Puis dans l'application (GitHub Pages) :
- Paramètres → Compte : clique sur « Se connecter avec Google » (l'URL du backend vient de Paramètres → Connexions → Avancé → Backend Finary). Le bouton « Se déconnecter » efface le jeton de session.
- Paramètres → Connexions → Avancé → Connexion IA : URL `https://<URL-DU-SERVICE>/api/ai` (valeur par défaut), modèle `gemini-3.5-flash-lite`, puis clique sur Tester. Le jeton de session Google suffit si la connexion Google est active ; sinon, colle le jeton `AGENT_IA_TOKEN`.
- Paramètres → Connexions → Avancé → Backend Finary : URL `https://<URL-DU-SERVICE>` (valeur par défaut), puis Paramètres → Connexions → Finary → « Connecter Finary » / « Ouvrir l'autorisation Finary ».

URL par défaut du frontend : `https://agent-ia-backend-73115442485.europe-west1.run.app` (et `/api/ai` pour l'IA). Elle reste modifiable dans Paramètres.

## 7. Changer un secret plus tard

```bash
printf '%s' '<NOUVELLE_VALEUR>' | gcloud secrets versions add Agent-IA-access-token --data-file=- --project <PROJET>
gcloud run services update agent-ia-backend --region europe-west1 --update-secrets AGENT_IA_TOKEN=Agent-IA-access-token:latest
```

Les versions actives sont limitées : détruis les anciennes versions inutilisées (`gcloud secrets versions destroy`) pour rester dans les 6 versions gratuites.
Ne change pas `TOKEN_ENC_KEY` sans réécrire le document Firestore : avec une autre clé, il devient illisible et le backend refuse les routes Finary sans l'écraser.
Changer `SESSION_SECRET` invalide les jetons de session en cours : il suffit de se reconnecter avec Google.
