import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  BrainCircuit,
  Check,
  History,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatTimeAgo } from '../lib/format';
import type { Conversation } from '../types';
import { ChatView } from '../components/chat/ChatView';
import { ConfirmDialog, EmptyState, Modal, PageHeader } from '../components/ui';

export default function Assistant() {
  const {
    settings,
    conversations,
    activeConversationId,
    setActiveConversationId,
    createConversation,
    deleteConversation,
    renameConversation,
    toast,
  } = useApp();

  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Conversation | null>(null);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  const activeConversation = conversations.find((conversation) => conversation.id === activeConversationId) ?? null;

  const sortedConversations = useMemo(
    () => [...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [conversations],
  );

  const filteredConversations = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return sortedConversations;
    return sortedConversations.filter(
      (conversation) =>
        conversation.title.toLowerCase().includes(query) ||
        conversation.messages.some((message) => message.content.toLowerCase().includes(query)),
    );
  }, [sortedConversations, search]);

  const focusInput = () => {
    window.setTimeout(() => document.getElementById('chat-input')?.focus(), 80);
  };

  const handleNewConversation = () => {
    if (activeConversation && activeConversation.messages.length === 0) {
      setActiveConversationId(activeConversation.id);
    } else {
      createConversation('general');
    }
    setEditingId(null);
    setSearch('');
    setMobileHistoryOpen(false);
    focusInput();
  };

  const handleSelectConversation = (id: string) => {
    setActiveConversationId(id);
    setEditingId(null);
    setMobileHistoryOpen(false);
  };

  const startRename = (conversation: Conversation) => {
    setEditingId(conversation.id);
    setEditTitle(conversation.title);
  };

  const commitRename = () => {
    if (!editingId) return;
    const clean = editTitle.trim();
    if (clean) renameConversation(editingId, clean);
    setEditingId(null);
    setEditTitle('');
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    if (editingId === deleteTarget.id) setEditingId(null);
    deleteConversation(deleteTarget.id);
    toast('Conversation supprimée de ce navigateur.', 'success');
    setDeleteTarget(null);
  };

  const renderConversationBrowser = () => (
    <div className="flex min-h-0 flex-1 flex-col">
      <button type="button" className="btn-primary w-full !py-2.5 !text-[13px]" onClick={handleNewConversation}>
        <Plus size={16} aria-hidden="true" />
        Nouvelle conversation
      </button>

      <div className="relative mt-3">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
        <label htmlFor={mobileHistoryOpen ? 'conversation-search-mobile' : 'conversation-search'} className="sr-only">
          Rechercher dans les conversations
        </label>
        <input
          id={mobileHistoryOpen ? 'conversation-search-mobile' : 'conversation-search'}
          className="input !py-2 !pl-8.5 !pl-9 !text-xs"
          placeholder="Rechercher une conversation…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="mt-3 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
        {conversations.length === 0 ? (
          <EmptyState
            compact
            icon={MessageSquare}
            title="Aucune conversation"
            description="Posez une première question : elle sera enregistrée ici, même sans modèle connecté."
            className="py-8"
          />
        ) : filteredConversations.length === 0 ? (
          <EmptyState compact icon={Search} title="Aucun résultat" description="Aucune conversation ne contient ce mot." className="py-8" />
        ) : (
          filteredConversations.map((conversation) => {
            const isActive = conversation.id === activeConversationId;
            const isEditing = editingId === conversation.id;
            return (
              <div
                key={conversation.id}
                className={clsx(
                  'rounded-xl border px-2 py-2 transition-colors',
                  isActive ? 'border-accent/40 bg-accent/[0.1]' : 'border-transparent hover:bg-white/[0.035]',
                )}
              >
                {isEditing ? (
                  <div className="flex items-center gap-1.5">
                    <label htmlFor={`rename-${conversation.id}`} className="sr-only">
                      Nouveau nom de la conversation
                    </label>
                    <input
                      id={`rename-${conversation.id}`}
                      className="input !py-1.5 !text-xs"
                      value={editTitle}
                      onChange={(event) => setEditTitle(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          commitRename();
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          setEditingId(null);
                          setEditTitle('');
                        }
                      }}
                      maxLength={80}
                      autoFocus
                    />
                    <button type="button" className="btn-icon h-7 w-7 text-positive hover:text-positive" onClick={commitRename} aria-label="Enregistrer le nouveau nom" title="Enregistrer">
                      <Check size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon h-7 w-7"
                      onClick={() => {
                        setEditingId(null);
                        setEditTitle('');
                      }}
                      aria-label="Annuler le renommage"
                      title="Annuler"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start gap-1">
                    <button
                      type="button"
                      onClick={() => handleSelectConversation(conversation.id)}
                      className="min-w-0 flex-1 rounded-lg px-1.5 py-1 text-left focus-visible:ring-2 focus-visible:ring-accent/50"
                      aria-current={isActive ? 'true' : undefined}
                    >
                      <span className="block truncate text-[13px] font-medium text-ink">{conversation.title}</span>
                      <span className="mt-1 block truncate text-[11px] text-muted">
                        {formatTimeAgo(conversation.updatedAt)} · {conversation.messages.length} message{conversation.messages.length > 1 ? 's' : ''}
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button type="button" className="btn-icon h-7 w-7" onClick={() => startRename(conversation)} aria-label={`Renommer « ${conversation.title} »`} title="Renommer">
                        <Pencil size={13} aria-hidden="true" />
                      </button>
                      <button type="button" className="btn-icon h-7 w-7 hover:text-negative" onClick={() => setDeleteTarget(conversation)} aria-label={`Supprimer « ${conversation.title} »`} title="Supprimer">
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Intelligence"
        icon={BrainCircuit}
        title="Assistant IA"
        subtitle="Conversations enregistrées dans ce navigateur. Les réponses proviennent uniquement du modèle que vous avez configuré : aucun modèle n’est simulé."
        actions={
          <Link to="/parametres?focus=ia" className="btn-secondary">
            <Settings2 size={16} aria-hidden="true" />
            Configurer l’IA
          </Link>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* Historique (bureau) */}
        <aside className="card hidden min-h-0 flex-col overflow-hidden p-3 lg:flex lg:h-[calc(100dvh-16rem)] lg:min-h-[560px]">
          <div className="flex items-center justify-between px-2 pb-2 pt-1">
            <p className="section-kicker">Conversations</p>
            <span className="tabular text-[11px] text-muted">{conversations.length}</span>
          </div>
          {renderConversationBrowser()}
        </aside>

        {/* Conversation */}
        <section className="card flex h-[calc(100dvh-11rem)] min-h-[560px] min-w-0 flex-col overflow-hidden lg:h-[calc(100dvh-16rem)]">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-4 py-3.5 sm:px-5">
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold tracking-tight text-ink">{activeConversation ? activeConversation.title : 'Nouvelle conversation'}</h2>
              <p className="mt-0.5 truncate text-[11px] text-muted">
                {activeConversation
                  ? `${activeConversation.messages.length} message${activeConversation.messages.length > 1 ? 's' : ''} · ${settings.ai.status === 'connected' ? 'modèle connecté' : 'historique local'}`
                  : 'La conversation sera créée à votre premier message.'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button type="button" className="btn-secondary !px-2.5 !py-1.5 !text-xs lg:hidden" onClick={() => setMobileHistoryOpen(true)}>
                <History size={14} aria-hidden="true" />
                Historique
              </button>
              <button type="button" className="btn-icon" onClick={handleNewConversation} aria-label="Nouvelle conversation" title="Nouvelle conversation">
                <Plus size={18} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="min-h-0 flex-1">
            <ChatView variant="page" />
          </div>
        </section>
      </div>

      {/* Historique (mobile) */}
      <Modal open={mobileHistoryOpen} onClose={() => setMobileHistoryOpen(false)} title="Historique des conversations" description="Recherchez, renommez, supprimez ou ouvrez une conversation." size="md">
        <div className="flex h-[62vh] min-h-[320px] flex-col">{renderConversationBrowser()}</div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Supprimer cette conversation ?"
        description={
          deleteTarget
            ? `« ${deleteTarget.title} » et ses ${deleteTarget.messages.length} message${deleteTarget.messages.length > 1 ? 's' : ''} seront supprimés de ce navigateur. Cette action est irréversible.`
            : ''
        }
        confirmLabel="Supprimer la conversation"
      />
    </div>
  );
}
