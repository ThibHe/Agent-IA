import { Link } from 'react-router-dom';
import {
  Inbox,
  Mail,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Badge, EmptyState, InfoBanner, PageHeader } from '../components/ui';

const FEATURES = [
  {
    icon: Search,
    title: 'Liste et recherche',
    description: 'Lister les messages, filtrer par expéditeur ou mot-clé et ouvrir un message sans quitter l’application.',
  },
  {
    icon: Sparkles,
    title: 'Résumés IA',
    description: 'Résumer un fil ou un message avec le modèle IA que vous avez configuré, sans envoyer vos emails à un service non choisi.',
  },
  {
    icon: Reply,
    title: 'Réponses avec confirmation',
    description: 'Préparer un brouillon de réponse, le relire, puis demander une confirmation explicite avant tout envoi.',
  },
];

export default function Emails() {
  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Communication"
        icon={Mail}
        title="Emails"
        subtitle="Le module de messagerie est prêt côté interface, mais aucune boîte email n’est connectée. Rien n’est simulé."
        actions={
          <Link to="/parametres" className="btn-secondary">
            Ouvrir les paramètres
          </Link>
        }
      />

      <InfoBanner tone="warning" title="Boîte email non connectée">
        Aucun message n’est chargé, aucun résumé n’est généré et aucune réponse ne peut être envoyée. La connexion se fera par un backend sécurisé avec autorisation OAuth (Gmail ou IMAP). Aucun mot de passe de messagerie n’est demandé dans l’application.
      </InfoBanner>

      {/* Aperçu de l'interface, volontairement inactif */}
      <section className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border/70 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-white/[0.03] text-muted">
              <Inbox size={15} aria-hidden="true" />
            </span>
            <div>
              <h2 className="section-title">Boîte de réception</h2>
              <p className="mt-0.5 text-xs text-muted">Aperçu des commandes qui seront actives après connexion.</p>
            </div>
          </div>
          <Badge tone="neutral">Backend requis</Badge>
        </div>

        <div className="flex flex-col gap-2.5 border-b border-border/60 bg-surface/40 px-4 py-3 sm:flex-row sm:px-5" aria-hidden="true">
          <div className="relative flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted/60" />
            <input className="input !cursor-not-allowed !py-2 !pl-9 !text-[13px] opacity-55" placeholder="Rechercher dans les messages…" disabled />
          </div>
          <button type="button" className="btn-secondary !cursor-not-allowed !py-2 !text-xs opacity-55" disabled>
            <Send size={14} />
            Écrire
          </button>
        </div>

        <EmptyState
          icon={Inbox}
          title="Aucun email à afficher"
          description="Connectez une boîte email via un backend sécurisé pour retrouver ici vos messages, leurs résumés et vos brouillons de réponse."
          action={
            <Link to="/assistant" className="btn-secondary">
              Ouvrir l’assistant IA
            </Link>
          }
        />
      </section>

      {/* Fonctionnalités prévues */}
      <section aria-label="Fonctionnalités du module Emails" className="grid gap-5 md:grid-cols-3">
        {FEATURES.map((feature) => {
          const Icon = feature.icon;
          return (
            <article key={feature.title} className="card p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-white/[0.03] text-muted">
                  <Icon size={17} aria-hidden="true" />
                </span>
                <Badge tone="neutral">Indisponible</Badge>
              </div>
              <h3 className="mt-3.5 text-sm font-semibold tracking-tight text-ink">{feature.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">{feature.description}</p>
            </article>
          );
        })}
      </section>

      {/* Ce qui est prévu */}
      <section className="card p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-positive/25 bg-positive/10 text-positive">
            <ShieldCheck size={17} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="section-title">Connexion prévue : autorisation, lecture, confirmation</h2>
            <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-muted">
              <li>• Autorisation OAuth accordée par vous à un backend de confiance ; les jetons restent côté serveur.</li>
              <li>• Lecture des messages et recherche pour alimenter la liste et le widget du tableau de bord.</li>
              <li>• Résumé IA uniquement si un modèle est configuré et que vous le demandez.</li>
              <li>• Préparation d’une réponse en brouillon, puis confirmation explicite avant tout envoi.</li>
            </ul>
            <p className="mt-3 text-[11px] leading-relaxed text-muted/75">
              Tant que ce backend n’est pas disponible, l’application n’affiche aucun faux message et n’envoie aucun email.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
