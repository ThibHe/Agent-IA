# JARVIS — Centre de contrôle personnel

Application Web personnelle, entièrement en français et sans dépendance payante : assistant IA, tableau de bord financier et patrimonial, agenda, actualités RSS, automatisations n8n et documents. Le tout dans une interface sombre « Dark Red Futuristic » (React, TypeScript, Vite, Tailwind CSS, Lucide, Recharts).

> **Principe de base : aucun chiffre, message ou statut n'est inventé.** Tant qu'un service n'est pas réellement connecté (IA, Finary, emails, n8n), l'interface l'indique clairement. Un jeu de démonstration est disponible **uniquement par clic**, avec un bandeau permanent et un bouton pour l'effacer.

## Sommaire

- [Démarrage rapide](#démarrage-rapide)
- [Fonctionnalités](#fonctionnalités)
- [Stockage local et confidentialité](#stockage-local-et-confidentialité)
- [Assistant IA (Ollama / compatible OpenAI)](#assistant-ia-ollama--compatible-openai)
- [Connexion Finary (backend requis)](#connexion-finary-backend-requis)
- [Automatisations n8n](#automatisations-n8n)
- [Actualités RSS](#actualités-rss)
- [Calculs financiers](#calculs-financiers)
- [Déploiement GitHub Pages](#déploiement-github-pages)
- [Structure du projet](#structure-du-projet)
- [Limites connues](#limites-connues)

## Démarrage rapide

Prérequis : [Bun](https://bun.sh) (recommandé, utilisé par le workflow de déploiement) ou Node.js 20+.

```bash
bun install
bun run dev        # http://127.0.0.1:5173
bun run typecheck  # vérification TypeScript
bun run build      # vérification TypeScript + build de production dans dist/
bun run preview    # prévisualisation du build de production
```

Avec npm : `npm install`, puis `npm run dev`, `npm run build`, etc.

## Fonctionnalités

| Module | Ce qui fonctionne réellement |
| --- | --- |
| **Dashboard** | 4 indicateurs (patrimoine net, portefeuille, dettes, performance), section **Objectifs** (objectifs Finary : matelas de sécurité, projet de vie, progression et échéance), courbe d'évolution avec périodes 1 mois → maximum, répartition par catégorie, widgets d'organisation (rendez-vous, tâches, emails, actualités, automatisations). Widgets réorganisables, masquables, agrandissables ; disposition enregistrée. |
| **Assistant IA** | Conversations multiples, historique, recherche, renommage, suppression, Markdown + blocs de code, copie, indicateur de génération, gestion d'erreurs. 4 modes : Général, Personnel, Finance, Recherche. |
| **Chat flottant** | Bouton discret sur toutes les pages, panneau latéral (plein écran sur mobile, agrandissable sur ordinateur), fermeture par Échap, conversation conservée. |
| **Patrimoine** (onglet unique) | Regroupe les crédits, opérations, investissements et le patrimoine avec trois sous-vues internes : **Vue d’ensemble** (synthèse actifs/dettes, répartition, courbe nette, relevés de valorisation, rendement annualisé et performance pondérée des flux), **Crédits & opérations** (crédits, journal des versements, retraits, achats, ventes, dividendes, frais et splits) et **Investissements** (tableau filtrable et triable, outil de split, historique et performances). Les comptes bancaires ne sont pas gérés. Les anciennes routes `/finances` et `/investissements` redirigent automatiquement. |
| **Finary** | Page de statut, autorisations, synchronisation et configuration du backend sécurisé. Affiche « Connexion Finary non configurée. » tant qu'aucun backend ne répond. |
| **Agenda** | Vues mois / semaine / jour, événements, tâches avec priorité et échéance, rappels par notification navigateur. |
| **Emails** | Module présenté comme **non connecté** : aucun message fictif. La connexion nécessite un backend OAuth (voir plus bas). |
| **Actualités** | Flux RSS/Atom réellement interrogés depuis le navigateur, sources et catégories personnalisables, recherche, favoris, cache local des articles. |
| **Automatisations** | Workflows n8n déclenchés par webhook (`POST` réel), statuts, historique, exécution manuelle, activation/désactivation. |
| **Documents** | Import local (IndexedDB), prévisualisation (PDF, images, texte), classement, tags, notes, recherche. |
| **Paramètres** | Nom et signature de l'assistant (utilisé partout, aucun texte figé), thème Cramoisi par défaut + couleur secondaire (Rubis)/densité, **sécurité & mode présentation** (lecture seule, code de sortie haché localement), connexion IA, Finary, n8n, proxy RSS, notifications, sauvegarde/import/export JSON, réinitialisation. Le sommaire latéral suit la section visible pendant le défilement. |

## Stockage local et confidentialité

- **Aucune donnée ne quitte votre appareil** sans votre action. Rien n'est envoyé à un serveur JARVIS : il n'y a pas de backend JARVIS.
- Préférences, finances, agenda, chat, actualités et automatisations sont stockés dans `localStorage` (clés `jarvis.*`). Les fichiers importés sont stockés dans **IndexedDB** (`jarvis-documents`).
- **Limites** : `localStorage` tourne autour de 5 Mo selon le navigateur ; les documents sont limités par le quota du navigateur (50 Mo par fichier côté application, quota réel affiché). Les données disparaissent si vous videz les données du site, changez de navigateur ou d'appareil. Il n'y a **pas de synchronisation entre appareils** tant qu'un backend n'est pas branché.
- **Export / import** : Paramètres → Sauvegarde. L'export JSON contient toutes les données locales (y compris les URL de webhooks, qui peuvent contenir des jetons secrets) et **pas** les fichiers binaires des documents. Ne partagez pas une sauvegarde publiquement.
- **Suppression** : Paramètres → réinitialisation totale (données locales et IndexedDB). Le bandeau de démonstration permet aussi d'effacer les seules données de démo.
- **Sécurité** : aucune clé API, aucun mot de passe et aucun secret ne doit être placé dans le code ou dans le dépôt. Les clés éventuelles d'un backend IA ou Finary restent côté serveur.

## Assistant IA (Ollama / compatible OpenAI)

L'IA n'est **jamais simulée**. Sans URL + modèle configurés, le chat affiche une erreur et un lien vers les paramètres.

1. Paramètres → Connexion IA.
2. Renseignez une URL de base compatible OpenAI, par exemple `http://localhost:11434/v1`, et le nom exact du modèle (ex. `llama3.1:8b`).
3. « Tester la connexion » appelle réellement `GET {url}/models`. L'envoi d'un message appelle `POST {url}/chat/completions` (flux non streaming).
4. Les modes **Personnel** et **Finance** joignent automatiquement un résumé local des données concernées (agenda/tâches ou finances) au message envoyé. Rien n'est envoyé en mode Général ou Recherche en dehors de la conversation.

**Ollama en local** : autorisez l'origine de JARVIS, par exemple :

```bash
OLLAMA_ORIGINS="http://127.0.0.1:5173,https://votre-compte.github.io" ollama serve
```

Pour une clé API, utilisez un backend compatible OpenAI qui garde la clé côté serveur et gère CORS ; ne saisissez jamais de clé secrète dans le frontend, elle serait visible dans le navigateur.

## Connexion Finary (backend requis)

La connexion officielle passe par le **connecteur MCP Finary** `https://public-api.finary.com/mcp`, avec autorisation utilisateur et accès en **lecture seule**. Le navigateur ne contacte jamais Finary directement, ne demande aucun mot de passe Finary et ne stocke aucun jeton. **La page Finary indique « Connexion Finary non configurée. » tant qu'aucun backend opérationnel n'est renseigné.**

### Backend local fourni (`backend/finary-server.ts`)

Le dépôt contient un backend local qui fait le pont entre JARVIS et le connecteur MCP officiel : OAuth 2.0 avec PKCE et inscription automatique du client auprès de Finary, jetons conservés sur votre machine dans `backend/.data/finary.json` (ignoré par Git), aucune écriture chez Finary.

1. Sur votre ordinateur : `bun run backend` (le serveur écoute sur `http://localhost:8787`).
2. Dans JARVIS : Patrimoine → Connexion Finary, renseignez `http://localhost:8787` comme URL du backend et enregistrez.
3. Cliquez sur **Connecter Finary**. Le navigateur s'ouvre sur l'écran Finary : choisissez vos accès, puis cliquez sur **Autoriser l'accès en lecture seule**.
4. Revenez sur JARVIS et cliquez sur **Vérifier le statut**, puis sur **Synchroniser**.

Le site public (`https://thibhe.github.io`) peut appeler ce backend local tant que le serveur tourne et que votre navigateur l'autorise (CORS et accès réseau privé déjà configurés pour cette origine). Pour couper l'accès : `POST http://localhost:8787/api/finary/disconnect` ou retirez le connecteur dans votre compte Finary.

Le backend local expose `GET /api/finary/status`, `GET /api/finary/authorize`, `GET /api/finary/callback`, `POST /api/finary/sync`, `GET /api/finary/tools` et `POST /api/finary/disconnect`.

Données récupérées par la synchronisation (outils MCP `get_portfolio_overview`, `accounts`, `holdings`, `get_wealth_history`, tous en lecture seule) :

- **Actifs** : chaque ligne des comptes d'investissement, d'épargne, de crypto et d'immobilier (SCPI), avec quantité, prix moyen et valeur actuelle. Les montants en devise étrangère sont convertis en euros avec les cours fournis par Finary, sinon avec les taux BCE (frankfurter.dev). Catégories JARVIS : les ETF sont reconnus par leur nom (ETF, UCITS, MSCI World, S&P 500, iShares, etc.), le reste va dans Actions ; SCPI, crypto et épargne selon le type Finary.
- **Crédits** : les emprunts Finary (capital restant dû, mensualité, taux).
- **Relevés** : l'historique de patrimoine net Finary (famille), sans point inventé.
- **Objectifs** : les objectifs Finary (`goals`) avec leur progression, statut, échéance, versement prévu et mois de dépenses couverts, affichés sur le Dashboard.
- **Actualisation** : la synchronisation se relance automatiquement à chaque ouverture ou rafraîchissement du site, dès que le backend est joignable et que les données affichées viennent de Finary (ou sont vides). Une modification faite dans Finary apparaît donc au prochain chargement.
- **Non importés** : les comptes bancaires (`checking`), les opérations (aucun outil MCP Finary accessible ne les expose) et les objectifs.
- Le total du portefeuille et le patrimoine net calculés par JARVIS correspondent aux chiffres du connecteur Finary (`balance_sheet`). Si un compte bancaire courant est ajouté dans Finary, il ne sera pas compté dans JARVIS.

### Contrat attendu d'un autre backend

Configurez l'URL du backend dans la page **Finary** (adresse de base sans slash final). Le backend doit exposer ces deux routes, avec CORS autorisé pour l'origine de JARVIS :

### `GET /api/finary/status`

```json
{
  "connected": true,
  "lastSyncAt": "2026-12-31T09:00:00.000Z",
  "scopes": ["holdings:read", "liabilities:read"],
  "authorizeUrl": "https://votre-backend.exemple.fr/finary/authorize",
  "error": null
}
```

- `connected` doit valoir strictement `true` ; sinon la page reste « Déconnecté ».
- `authorizeUrl` (facultatif) alimente le bouton « Connecter Finary » : l'autorisation OAuth se fait chez Finary via le backend.
- `error` (facultatif) est affiché comme erreur éventuelle.

### `POST /api/finary/sync`

```json
{
  "syncedAt": "2026-12-31T09:05:00.000Z",
  "holdings": [{ "id": "…", "name": "ETF MSCI World", "symbol": "CW8", "category": "etf", "quantity": 34, "avgPrice": 420.5, "currentPrice": 512.3 }],
  "liabilities": [{ "id": "…", "name": "Prêt immobilier", "type": "credit_immobilier", "balance": 150000, "monthlyPayment": 950, "rate": 1.35 }],
  "transactions": [{ "id": "…", "date": "2026-12-01", "label": "Versement PEA", "type": "deposit", "amount": 500 }],
  "snapshots": [{ "date": "2026-12-01", "netWorth": 213950, "portfolioValue": 364950, "invested": 315792, "note": "Relevé mensuel" }]
}
```

- Les tableaux peuvent être omis ou vides ; au moins une liste reconnue (`holdings`, `liabilities`, `transactions`, `snapshots`) est requise. Les champs inconnus sont ignorés, les valeurs sont normalisées (montants en euros, dates ISO `AAAA-MM-JJ`). Les comptes bancaires (`accounts`) et les identifiants de compte ne sont pas importés.
- Catégories d'actifs : voir `ASSET_CATEGORIES` dans `src/types.ts`. Types d'opérations : voir `TRANSACTION_TYPE_META`.
- La synchronisation **remplace** les finances locales après confirmation. Elle désactive le mode démonstration. Le backend ne doit fournir que les données réellement autorisées par le connecteur ; toutes les catégories ne sont pas nécessairement disponibles.
- Ne fabriquez pas d'historique : si le backend ne fournit pas de relevés, aucun point n'est inventé.

## Automatisations n8n

Dans **Automatisations**, ajoutez une automatisation avec l'URL d'un nœud **Webhook** n8n. « Exécuter » envoie réellement :

```http
POST <votre-url-webhook>
Content-Type: application/json

{ "source": "jarvis", "automationId": "…", "automationName": "…", "triggeredAt": "2026-12-31T09:00:00.000Z" }
```

Le résultat (succès HTTP 2xx, erreur HTTP, délai, échec réseau/CORS) est enregistré dans l'historique local (40 dernières exécutions par automatisation). En cas de blocage CORS, autorisez l'origine de JARVIS dans n8n ou passez par un backend. L'URL du webhook est stockée dans ce navigateur et incluse dans les exports : traitez-la comme un secret.

## Actualités RSS

Les sources par défaut sont interrogées directement depuis le navigateur (`fetch` + parsing RSS/Atom). Beaucoup de sites bloquent les requêtes cross-origin : les erreurs sont affichées source par source, sans article inventé. Si besoin, configurez un **proxy RSS** dans Paramètres ; l'URL du proxy peut contenir `{url}` (remplacé par l'URL encodée du flux) ou recevoir `?url=…` :

```text
https://mon-proxy.exemple.fr/?url={url}
```

## Calculs financiers

Tous les montants sont en euros et issus de vos saisies (aucun cours de marché en temps réel n'est utilisé).

- **Portefeuille** = tous les actifs saisis (`holdings`). **Patrimoine net** = portefeuille − dettes. Les comptes bancaires ne sont pas gérés.
- **Performance** : performance absolue (plus-value latente), pourcentage, rendement annualisé lorsque la durée est connue, et performance pondérée des flux (**Modified Dietz**) quand des versements/retraits sont présents.
- **Suivi hors dividendes et hors frais** : les opérations `dividend` et `fee` n'entrent pas dans le calcul de performance ; les splits ajustent quantité et prix moyen via l'outil dédié (et sont inversés à la suppression). Le journal des opérations est un historique : il ne modifie pas automatiquement soldes et positions, sauf l'outil Split (indiqué dans l'interface).
- **Historique** : les relevés de valorisation (souvent datés du 1er de chaque mois) servent de base à la courbe. Le point du jour utilise les données actuelles. Aucun cours ni relevé n'est inventé.
- **Mode démonstration** : `finance.demoMode = true`, bandeau permanent, toutes les valeurs sont fictives et signalées. Les performances de la démo ne doivent pas être interprétées comme réelles.

## Déploiement GitHub Pages

L'application est prête pour GitHub Pages :

- `vite.config.ts` utilise `base: './'` : les chemins d'assets sont relatifs et fonctionnent sur `https://<utilisateur>.github.io/<depot>/`, sur un site utilisateur ou sur un domaine personnalisé.
- Le routage utilise `HashRouter` (`/#/finances`, `/#/parametres`…) : aucune règle de réécriture serveur n'est nécessaire.
- `public/.nojekyll` évite l'ignorance des fichiers commençant par un underscore.
- Le workflow `.github/workflows/deploy.yml` construit l'application avec Bun (`bun install --frozen-lockfile`, `bun run build`) à chaque push sur `main` et publie `dist/` via GitHub Pages.

Mise en ligne :

1. Créez un dépôt GitHub et poussez le projet sur la branche `main` (le fichier `bun.lock` doit être versionné).
2. Dans le dépôt : **Settings → Pages → Build and deployment → Source : GitHub Actions**.
3. Poussez ou lancez le workflow **« Déployer JARVIS sur GitHub Pages »** (onglet Actions).
4. Ouvrez l'URL affichée par le déploiement. Aucune clé ni donnée personnelle ne doit être présente dans le dépôt.

## Structure du projet

```text
src/
  components/        UI réutilisable, coque, barre latérale, barre supérieure, graphiques, chat
  context/           AppContext : état global, persistance, CRUD, sauvegarde/import, chat, rappels
  hooks/             useNow, useReducedMotion
  lib/               finance, storage, ai, finary, rss, db (IndexedDB), demo, format
  pages/             Dashboard, Assistant, Wealth (onglet Patrimoine : Patrimoine, crédits et
                     opérations, Investments), Finary, Agenda, Emails, News, Automations, Documents,
                     Settings, NotFound
  types.ts           modèles, constantes et réglages par défaut
backend/             backend local Finary (OAuth + client MCP officiel, jetons hors Git)
.github/workflows/   déploiement GitHub Pages
public/              favicon, .nojekyll
```

Le nom de l'assistant est centralisé dans `settings.assistantName` (Paramètres → Identité) et se propage partout sans modifier le code. Les pages sont chargées en différé (`React.lazy` + `Suspense`).

## Limites connues

- **Pas de synchronisation multi-appareils** ni de compte utilisateur : tout est local au navigateur. L'authentification réelle viendra avec le backend.
- **Emails** : module volontairement non connecté (aucun message fictif). Une intégration réelle nécessite un backend OAuth (Gmail/Outlook) avec consentement, lecture, résumé IA et confirmation avant envoi.
- **IA** : pas de streaming token par token ; nécessite un serveur compatible OpenAI joignable depuis le navigateur (CORS).
- **Rappels** : notifications navigateur uniquement lorsque l'onglet JARVIS est ouvert et que les notifications sont autorisées.
- **Cours de marché** : aucune récupération automatique de cours ; les valorisations proviennent de vos saisies ou d'une synchronisation Finary.
- **Finary** : aucune donnée n'est récupérée tant que le backend sécurisé n'est pas déployé ; le contrat ci-dessus doit être implémenté côté serveur avec le connecteur MCP officiel.
- **Documents** : prévisualisation locale selon le type de fichier ; l'analyse IA des documents n'est pas encore branchée. Les fichiers ne sont pas inclus dans l'export JSON.
- **Sécurité** : les données locales ne sont pas chiffrées ; utilisez un appareil de confiance et verrouillé. Le mode présentation bloque toutes les écritures depuis l'interface et redemande le code de sortie, mais il reste une protection locale : une personne qui maîtrise les outils du navigateur peut contourner le stockage local. Une vraie protection par utilisateur demande une authentification côté serveur.
