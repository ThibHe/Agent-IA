# Déploiement sécurisé du backend JARVIS sur Cloud Run

Service existant : `jarvis-backend` — région `europe-west1`.
Scaling : 0 à 1 instance, facturation par requêtes (valeur par défaut de Cloud Run).
Les secrets viennent de **Google Secret Manager** ; aucun secret n'est écrit dans la commande de déploiement ni dans l'image.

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

## 2. Créer les deux secrets sans passer par l'historique du shell

```bash
# Jeton d'accès aléatoire (32 octets) — à recopier ensuite dans Paramètres > Connexion IA
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create Agent-IA-access-token --data-file=- --project <PROJET>

# Clé Gemini créée sur https://aistudio.google.com/apikey
printf '%s' '<CLE_GEMINI>' | gcloud secrets create Agent-IA-gemini-key --data-file=- --project <PROJET>
```

Pour ne pas laisser la clé dans l'historique, préfère une saisie interactive :
`read -rs CLE && printf '%s' "$CLE" | gcloud secrets create Agent-IA-gemini-key --data-file=- && unset CLE`

## 3. Autoriser le compte de service Cloud Run à lire les secrets

```bash
PROJECT_NUMBER=$(gcloud projects describe <PROJET> --format='value(projectNumber)')
SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
for SECRET in Agent-IA-access-token Agent-IA-gemini-key; do
  gcloud secrets add-iam-policy-binding "$SECRET" \
    --member="serviceAccount:${SA}" \
    --role="roles/secretmanager.secretAccessor" \
    --project <PROJET>
done
```

## 4. Déployer `jarvis-backend`

```bash
PROJECT_NUMBER=$(gcloud projects describe <PROJET> --format='value(projectNumber)')

gcloud run deploy jarvis-backend \
  --source . \
  --project <PROJET> \
  --region europe-west1 \
  --allow-unauthenticated \
  --min-instances 0 --max-instances 1 \
  --set-secrets AGENT_IA_TOKEN=Agent-IA-access-token:1,GEMINI_API_KEY=Agent-IA-gemini-key:1 \
  --set-env-vars FINARY_BACKEND_URL=https://<URL-DU-SERVICE>
```

- `--allow-unauthenticated` est nécessaire : le navigateur sur GitHub Pages appelle le backend sans compte Google. L'accès aux données reste protégé par le jeton `AGENT_IA_TOKEN` (le secret Secret Manager s'appelle `Agent-IA-access-token`).
- Le nom de variable Cloud Run ne peut pas contenir de tiret (`AGENT-IA_TOKEN`) sans casser les shells POSIX : on monte donc le secret `Agent-IA-access-token` dans la variable `AGENT_IA_TOKEN`. Le backend accepte aussi `AGENT-IA_TOKEN` et l'ancien nom `JARVIS_TOKEN` en repli.
- Si des variables d'environnement contenant des secrets avaient déjà été posées sur le service, retire-les : `--remove-env-vars JARVIS_TOKEN,JARVIS-TOKEN,GEMINI_API_KEY` (remplacées par `--set-secrets`).
- Récupère l'URL : `gcloud run services describe jarvis-backend --region europe-west1 --format='value(status.url)'`.
- Relance le déploiement avec `FINARY_BACKEND_URL=https://<URL-DU-SERVICE>` pour que le retour OAuth Finary soit correct.

## 5. Vérifier après déploiement

```bash
URL=https://<URL-DU-SERVICE>
curl -s -o /dev/null -w '%{http_code}\n' "$URL/health"                    # 200
curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/ai/models"            # 401
curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/finary/status"        # 401
curl -s -H "Authorization: Bearer <JETON>" "$URL/api/ai/models"          # 200, liste de modèles gratuits
curl -s -X POST "$URL/api/ai/chat/completions" \
  -H "Authorization: Bearer <JETON>" -H "Content-Type: application/json" \
  -d '{"model":"gemini-3.5-flash-lite","messages":[{"role":"user","content":"Bonjour"}]}'  # vraie réponse Gemini (clé réelle)
```

Puis dans l'application (GitHub Pages) :
- Paramètres → Connexion IA : URL `https://<URL-DU-SERVICE>/api/ai`, modèle `gemini-3.5-flash-lite`, colle le jeton, clique sur Tester.
- Paramètres → Finary : URL `https://<URL-DU-SERVICE>`, puis page Finary → « Ouvrir l'autorisation Finary ».

## 6. Changer un secret plus tard

```bash
printf '%s' '<NOUVELLE_VALEUR>' | gcloud secrets versions add Agent-IA-access-token --data-file=- --project <PROJET>
gcloud run services update jarvis-backend --region europe-west1 --update-secrets AGENT_IA_TOKEN=Agent-IA-access-token:latest
```

Les versions actives sont limitées : détruis les anciennes versions inutilisées (`gcloud secrets versions destroy`) pour rester dans les 6 versions gratuites.
