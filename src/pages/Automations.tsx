import { useEffect, useMemo, useState, type FormEvent } from 'react';
import clsx from 'clsx';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  Link2,
  Loader2,
  Pencil,
  Play,
  Plus,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatDateTime, formatTimeAgo, uid } from '../lib/format';
import type { Automation, AutomationRun } from '../types';
import { Badge, ConfirmDialog, EmptyState, InfoBanner, Modal, PageHeader } from '../components/ui';

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function isValidWebhookUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Formulaire : automatisation
// ---------------------------------------------------------------------------

function AutomationModal({
  open,
  automation,
  onClose,
  onSave,
}: {
  open: boolean;
  automation: Automation | null;
  onClose: () => void;
  onSave: (automation: Automation) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(automation?.name ?? '');
    setDescription(automation?.description ?? '');
    setWebhookUrl(automation?.webhookUrl ?? '');
    setError('');
  }, [open, automation]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Le nom de l’automatisation est obligatoire.');
      return;
    }
    const url = webhookUrl.trim();
    if (!isValidWebhookUrl(url)) {
      setError('L’URL du webhook doit être une adresse http:// ou https:// valide.');
      return;
    }
    onSave({
      id: automation?.id ?? uid('auto'),
      name: name.trim(),
      description: description.trim(),
      webhookUrl: url,
      lastRunAt: automation?.lastRunAt ?? null,
      lastStatus: automation?.lastStatus ?? null,
      history: automation?.history ?? [],
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={automation ? 'Modifier l’automatisation' : 'Nouvelle automatisation'}
      description="Une automatisation de l’application appelle une URL de webhook n8n par une requête POST. Le déclenchement reste manuel depuis cette page."
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" form="automation-form" className="btn-primary">
            {automation ? 'Enregistrer' : 'Ajouter l’automatisation'}
          </button>
        </>
      }
    >
      <form id="automation-form" onSubmit={handleSubmit} className="grid gap-4" noValidate>
        <div>
          <label htmlFor="automation-name" className="label">
            Nom *
          </label>
          <input id="automation-name" className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex. Rapport matinal" autoFocus maxLength={80} />
        </div>
        <div>
          <label htmlFor="automation-description" className="label">
            Description — facultative
          </label>
          <input id="automation-description" className="input" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Ce que fait le workflow n8n" maxLength={160} />
        </div>
        <div>
          <label htmlFor="automation-url" className="label">
            URL du webhook n8n *
          </label>
          <input
            id="automation-url"
            type="url"
            className="input font-mono !text-[12px]"
            value={webhookUrl}
            onChange={(event) => setWebhookUrl(event.target.value)}
            placeholder="https://n8n.exemple.fr/webhook/…"
            spellCheck={false}
            autoComplete="off"
          />
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
            Utilisez l’URL de production (ou de test) du nœud Webhook de n8n. Le corps envoyé est un JSON contenant <code className="font-mono text-ink/80">source</code>, <code className="font-mono text-ink/80">automationId</code>, <code className="font-mono text-ink/80">automationName</code> et <code className="font-mono text-ink/80">triggeredAt</code>.
          </p>
        </div>
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-400/[0.055] px-3.5 py-3 text-[11px] leading-relaxed text-amber-100/90">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />
          <p>
            Une URL de webhook peut contenir un jeton secret. Elle est stockée uniquement dans ce navigateur et incluse dans vos sauvegardes JSON : ne partagez pas une sauvegarde publiquement. Pour un usage plus robuste, passez par un backend qui garde l’URL secrète.
          </p>
        </div>
        {error && (
          <p className="text-sm text-negative" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function RunRow({ run }: { run: AutomationRun }) {
  return (
    <li className="flex items-start gap-2.5 py-2.5">
      {run.status === 'success' ? (
        <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" />
      ) : (
        <XCircle size={15} className="mt-0.5 shrink-0 text-negative" aria-hidden="true" />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-ink">
          {run.status === 'success' ? 'Exécution réussie' : 'Échec de l’exécution'}
          <span className="ml-1.5 font-normal text-muted">· {formatTimeAgo(run.at)}</span>
        </p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
          {formatDateTime(run.at)} · {run.durationMs} ms{run.message ? ` · ${run.message}` : ''}
        </p>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Page Automatisations
// ---------------------------------------------------------------------------

export default function Automations() {
  const { automations, setAutomations, toast } = useApp();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAutomation, setEditingAutomation] = useState<Automation | null>(null);
  const [deleteAutomation, setDeleteAutomation] = useState<Automation | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const stats = useMemo(() => {
    const runs = automations.flatMap((automation) => automation.history);
    const success = runs.filter((run) => run.status === 'success').length;
    return {
      totalRuns: runs.length,
      successRate: runs.length > 0 ? (success / runs.length) * 100 : null,
      lastRunAt: runs.length > 0 ? [...runs].sort((a, b) => b.at.localeCompare(a.at))[0].at : null,
    };
  }, [automations]);

  const openNew = () => {
    setEditingAutomation(null);
    setModalOpen(true);
  };

  const saveAutomation = (automation: Automation) => {
    const isEdit = editingAutomation !== null;
    setAutomations((previous) => {
      const exists = previous.some((item) => item.id === automation.id);
      return exists ? previous.map((item) => (item.id === automation.id ? automation : item)) : [...previous, automation];
    });
    setModalOpen(false);
    setEditingAutomation(null);
    toast(isEdit ? 'Automatisation modifiée.' : 'Automatisation ajoutée.', 'success');
  };

  const confirmDelete = () => {
    if (!deleteAutomation) return;
    setAutomations((previous) => previous.filter((item) => item.id !== deleteAutomation.id));
    setDeleteAutomation(null);
    toast('Automatisation supprimée.', 'success');
  };

  const runAutomation = async (automation: Automation) => {
    if (runningId) return;
    setRunningId(automation.id);
    const startedAt = performance.now();
    let success = false;
    let message = '';
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 20_000);
      try {
        const response = await fetch(automation.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            source: 'jarvis',
            automationId: automation.id,
            automationName: automation.name,
            triggeredAt: new Date().toISOString(),
          }),
          signal: controller.signal,
        });
        if (response.ok) {
          success = true;
          message = `Réponse HTTP ${response.status}.`;
        } else {
          message = `Le webhook a répondu ${response.status}.`;
        }
      } finally {
        window.clearTimeout(timer);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        message = 'Délai dépassé : le webhook n’a pas répondu en 20 secondes.';
      } else if (error instanceof TypeError) {
        message = "Échec réseau ou CORS : le webhook n'a pas pu être joint depuis le navigateur. Vérifiez l'URL et les autorisations CORS côté n8n.";
      } else {
        message = error instanceof Error ? error.message : 'Erreur inconnue.';
      }
    }
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    const run: AutomationRun = {
      id: uid('run'),
      at: new Date().toISOString(),
      status: success ? 'success' : 'error',
      durationMs,
      message,
    };
    setAutomations((previous) =>
      previous.map((item) =>
        item.id === automation.id
          ? { ...item, lastRunAt: run.at, lastStatus: run.status, history: [run, ...item.history].slice(0, 40) }
          : item,
      ),
    );
    setRunningId(null);
    if (success) toast(`« ${automation.name} » exécutée avec succès en ${durationMs} ms.`, 'success');
    else toast(`Échec de « ${automation.name} » : ${message}`, 'error');
  };

  const isRunning = (id: string) => runningId === id;

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Automatisation"
        icon={Zap}
        title="Automatisations"
        subtitle="Déclenchez vos workflows n8n par webhook. Chaque appel part réellement de votre navigateur et son résultat est conservé localement."
        actions={
          <button type="button" className="btn-primary" onClick={openNew}>
            <Plus size={16} aria-hidden="true" />
            Nouvelle automatisation
          </button>
        }
      />

      <InfoBanner tone="info" title="Connexion n8n par webhooks">
        Aucun workflow n’est simulé : une automatisation n’existe que si vous enregistrez l’URL d’un nœud Webhook n8n. Si le navigateur bloque l’appel (CORS), autorisez l’origine de l’application dans n8n ou passez par un backend.
      </InfoBanner>

      <section className="grid gap-3 sm:grid-cols-3" aria-label="Résumé des automatisations">
        <div className="card-flat px-4 py-3">
          <p className="section-kicker">Automatisations</p>
          <p className="tabular mt-1 text-xl font-semibold text-ink">{automations.length}</p>
        </div>
        <div className="card-flat px-4 py-3">
          <p className="section-kicker">Exécutions enregistrées</p>
          <p className="tabular mt-1 text-xl font-semibold text-ink">{stats.totalRuns}</p>
        </div>
        <div className="card-flat px-4 py-3">
          <p className="section-kicker">Taux de réussite</p>
          <p className={clsx('tabular mt-1 text-xl font-semibold', stats.successRate === null ? 'text-muted' : stats.successRate >= 80 ? 'text-positive' : 'text-amber-300')}>
            {stats.successRate === null ? '—' : `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(stats.successRate)} %`}
          </p>
        </div>
      </section>

      {automations.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Zap}
            title="Aucune automatisation configurée"
            description="Ajoutez l’URL d’un webhook n8n pour déclencher un workflow depuis l’application et suivre son historique d’exécution."
            action={
              <button type="button" className="btn-primary" onClick={openNew}>
                <Plus size={16} aria-hidden="true" />
                Ajouter une automatisation
              </button>
            }
          />
          <div className="grid gap-3 border-t border-border/60 px-4 py-5 sm:grid-cols-3 sm:px-6">
            {[
              { step: '1', title: 'Créez le workflow dans n8n', text: 'Ajoutez un nœud « Webhook » (méthode POST) comme point d’entrée.' },
              { step: '2', title: 'Copiez l’URL du webhook', text: 'Utilisez l’URL de production ou de test affichée par n8n.' },
              { step: '3', title: 'Ajoutez-la dans l’application', text: 'Nommez l’automatisation, enregistrez, puis cliquez sur « Exécuter ».' },
            ].map((item) => (
              <div key={item.step} className="rounded-xl border border-border/60 bg-white/[0.02] p-3.5">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-accent/30 bg-accent/10 text-[11px] font-semibold text-accent-bright">{item.step}</span>
                <p className="mt-2.5 text-[13px] font-medium text-ink">{item.title}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">{item.text}</p>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {automations.map((automation) => {
            const expanded = expandedId === automation.id;
            const visibleRuns = expanded ? automation.history : automation.history.slice(0, 3);
            return (
              <article key={automation.id} className="card flex min-w-0 flex-col p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-bright">
                      <Zap size={18} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-[15px] font-semibold tracking-tight text-ink">{automation.name}</h2>
                      {automation.description && <p className="mt-0.5 text-xs leading-relaxed text-muted">{automation.description}</p>}
                      <p className="mt-1.5 flex items-center gap-1.5 truncate text-[11px] text-muted" title="Hôte du webhook (l’URL complète reste locale)">
                        <Link2 size={12} className="shrink-0" aria-hidden="true" />
                        {hostOf(automation.webhookUrl)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button type="button" className="btn-icon h-8 w-8" aria-label={`Modifier ${automation.name}`} title="Modifier" onClick={() => { setEditingAutomation(automation); setModalOpen(true); }}>
                      <Pencil size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="btn-icon h-8 w-8 hover:text-negative" aria-label={`Supprimer ${automation.name}`} title="Supprimer" onClick={() => setDeleteAutomation(automation)}>
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={automation.lastStatus === 'success' ? 'positive' : automation.lastStatus === 'error' ? 'negative' : 'neutral'}>
                      {automation.lastStatus === 'success' ? 'Dernière exécution réussie' : automation.lastStatus === 'error' ? 'Dernière exécution en échec' : 'Jamais exécutée'}
                    </Badge>
                    {automation.lastRunAt && (
                      <span className="text-[11px] text-muted">
                        {formatTimeAgo(automation.lastRunAt)} · {formatDateTime(automation.lastRunAt)}
                      </span>
                    )}
                  </div>
                  <button type="button" className="btn-primary !px-3.5 !py-2 !text-xs" onClick={() => void runAutomation(automation)} disabled={runningId !== null}>
                    {isRunning(automation.id) ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                    {isRunning(automation.id) ? 'Exécution…' : 'Exécuter'}
                  </button>
                </div>

                <div className="mt-4 border-t border-border/60 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      <History size={13} aria-hidden="true" />
                      Historique ({automation.history.length})
                    </p>
                    {automation.history.length > 3 && (
                      <button type="button" className="btn-ghost !px-2 !py-1 !text-[11px]" onClick={() => setExpandedId(expanded ? null : automation.id)}>
                        {expanded ? 'Réduire' : `Voir tout (${automation.history.length})`}
                      </button>
                    )}
                  </div>
                  {automation.history.length === 0 ? (
                    <p className="mt-2 flex items-center gap-2 text-xs text-muted">
                      <Clock size={13} aria-hidden="true" />
                      Aucune exécution enregistrée. Cliquez sur « Exécuter » pour lancer le workflow.
                    </p>
                  ) : (
                    <ul className={clsx('mt-1 divide-y divide-border/50', expanded && 'max-h-72 overflow-y-auto pr-1')}>
                      {visibleRuns.map((run) => (
                        <RunRow key={run.id} run={run} />
                      ))}
                    </ul>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {stats.lastRunAt && (
        <p className="text-[11px] leading-relaxed text-muted/70">
          Dernière exécution, toutes automatisations confondues : {formatDateTime(stats.lastRunAt)}. Les 40 dernières exécutions de chaque automatisation sont conservées localement.
        </p>
      )}

      <AutomationModal
        open={modalOpen}
        automation={editingAutomation}
        onClose={() => {
          setModalOpen(false);
          setEditingAutomation(null);
        }}
        onSave={saveAutomation}
      />
      <ConfirmDialog
        open={deleteAutomation !== null}
        onClose={() => setDeleteAutomation(null)}
        onConfirm={confirmDelete}
        title="Supprimer cette automatisation ?"
        description={deleteAutomation ? `« ${deleteAutomation.name} » et son historique d’exécution seront supprimés de l’application. Le workflow n8n lui-même n’est pas modifié.` : ''}
        confirmLabel="Supprimer l’automatisation"
      />
    </div>
  );
}
