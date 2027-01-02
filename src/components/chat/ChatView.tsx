import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  AlertCircle,
  Check,
  Copy,
  SendHorizontal,
  Settings2,
  Square,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  AiError,
  buildChatRequestMessages,
  buildFinanceContext,
  buildPersonalContext,
  isAiConfigured,
  requestAiChat,
} from '../../lib/ai';
import {
  TOOL_DEFINITIONS,
  actionLabel,
  cancelAiAction,
  executeAiAction,
  validateToolCall,
} from '../../lib/aiActions';
import { formatTime, uid } from '../../lib/format';
import { STORAGE_KEYS, readJSON } from '../../lib/storage';
import type { AiAction, ChatMessage } from '../../types';
import { LogoMark } from '../Logo';
import { MarkdownContent, copyToClipboard } from './Markdown';

const SUGGESTIONS = [
  "Quelles sont mes priorités aujourd'hui ?",
  'Analyse la répartition de mon patrimoine.',
  'Prépare mon ordre du jour de demain.',
  'Aide-moi à organiser ma semaine en trois priorités.',
];

function ContextSwitch({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  hint: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onChange}
      className={clsx(
        'flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-accent/50',
        checked ? 'border-accent/35 bg-accent/[0.06]' : 'border-border/70 bg-white/[0.02]',
      )}
    >
      <span className="min-w-0">
        <span className="block text-[11px] font-medium text-ink/90">{label}</span>
        <span className="block text-[10px] leading-relaxed text-muted/75">{hint}</span>
      </span>
      <span
        className={clsx(
          'relative h-5 w-9 shrink-0 rounded-full border transition-colors',
          checked ? 'border-accent/60 bg-accent/75' : 'border-border bg-white/[0.05]',
        )}
        aria-hidden="true"
      >
        <span className={clsx('absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-white shadow transition-all duration-200', checked ? 'left-[18px]' : 'left-[2px]')} />
      </span>
    </button>
  );
}

function ActionCard({
  action,
  onConfirm,
  onCancel,
}: {
  action: AiAction;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const tone =
    action.status === 'done'
      ? 'border-positive/35 bg-positive/[0.06]'
      : action.status === 'error'
        ? 'border-negative/35 bg-negative/[0.06]'
        : action.status === 'cancelled'
          ? 'border-border/70 bg-white/[0.02] opacity-75'
          : 'border-amber-400/35 bg-amber-400/[0.05]';
  const statusLabel =
    action.status === 'done'
      ? 'Confirmée'
      : action.status === 'error'
        ? 'Erreur'
        : action.status === 'cancelled'
          ? 'Annulée'
          : 'En attente de confirmation';
  const statusTone =
    action.status === 'done'
      ? 'text-positive'
      : action.status === 'error'
        ? 'text-negative'
        : action.status === 'cancelled'
          ? 'text-muted'
          : 'text-amber-300';
  return (
    <div className={clsx('rounded-xl border p-3 text-left', tone)} data-action-status={action.status}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] font-semibold text-ink">{actionLabel(action.kind)}</p>
        <span className={clsx('text-[10px] font-semibold uppercase tracking-wider', statusTone)}>{statusLabel}</span>
      </div>
      {action.details.length > 0 && (
        <ul className="mt-2 space-y-1 text-[12px] leading-relaxed text-ink/85">
          {action.details.map((line, index) => (
            <li key={index} className="break-words">
              • {line}
            </li>
          ))}
        </ul>
      )}
      {action.error && (
        <p className="mt-2 break-words text-[11px] leading-relaxed text-negative" role="alert">
          {action.error}
        </p>
      )}
      {action.result && (
        <p className={clsx('mt-2 break-words text-[11px] leading-relaxed', action.status === 'done' ? 'text-positive' : 'text-muted')} role="status">
          {action.result}
        </p>
      )}
      {action.status === 'pending' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn-primary !py-1.5 !text-xs" onClick={onConfirm}>
            <Check size={14} aria-hidden="true" />
            Confirmer
          </button>
          <button type="button" className="btn-secondary !py-1.5 !text-xs" onClick={onCancel}>
            <X size={14} aria-hidden="true" />
            Annuler
          </button>
        </div>
      )}
    </div>
  );
}

/** Contenu conversationnel partagé par la page Assistant et le panneau latéral. */
export function ChatView({ variant }: { variant: 'page' | 'panel' }) {
  const {
    settings,
    updateAi,
    finance,
    events,
    tasks,
    setEvents,
    setTasks,
    conversations,
    activeConversationId,
    createConversation,
    addMessage,
    updateMessage,
    toast,
  } = useApp();

  const activeConversation = conversations.find((conversation) => conversation.id === activeConversationId) ?? null;
  const messages = activeConversation?.messages ?? [];
  const configured = isAiConfigured(settings.ai);
  const shareFinance = settings.ai.shareFinance !== false;
  const sharePersonal = settings.ai.sharePersonal !== false;

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Réinitialise la saisie quand on change de conversation.
  useEffect(() => {
    setLocalError(null);
    setInput('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId]);

  // Ajuste la hauteur de la zone de saisie.
  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [input]);

  // Défile vers le dernier message.
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length, sending, localError, activeConversationId]);

  const handleCopyResponse = async (message: ChatMessage) => {
    const ok = await copyToClipboard(message.content);
    if (!ok) {
      toast('Copie impossible dans ce navigateur.', 'error');
      return;
    }
    setCopiedId(message.id);
    toast('Réponse copiée.', 'success');
    window.setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 1800);
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const findAction = (conversationId: string, messageId: string, actionId: string): AiAction | null => {
    const conversation = conversations.find((item) => item.id === conversationId);
    const message = conversation?.messages.find((item) => item.id === messageId);
    return message?.actions?.find((action) => action.id === actionId) ?? null;
  };

  const replaceAction = (conversationId: string, messageId: string, actionId: string, next: AiAction) => {
    const conversation = conversations.find((item) => item.id === conversationId);
    const message = conversation?.messages.find((item) => item.id === messageId);
    if (!message?.actions) return;
    updateMessage(conversationId, messageId, {
      actions: message.actions.map((action) => (action.id === actionId ? next : action)),
    });
  };

  const handleConfirmAction = (conversationId: string, messageId: string, actionId: string) => {
    const action = findAction(conversationId, messageId, actionId);
    if (!action) return;
    const now = new Date();
    const result = executeAiAction(action, { tasks, events, now });
    if (result.ok) {
      if (result.tasks) setTasks(result.tasks);
      if (result.events) setEvents(result.events);
      replaceAction(conversationId, messageId, actionId, {
        ...action,
        status: 'done',
        result: result.message,
        error: undefined,
        updatedAt: now.toISOString(),
      });
      toast(result.message, 'success');
    } else {
      replaceAction(conversationId, messageId, actionId, {
        ...action,
        status: 'error',
        error: result.message,
        updatedAt: now.toISOString(),
      });
    }
  };

  const handleCancelAction = (conversationId: string, messageId: string, actionId: string) => {
    const action = findAction(conversationId, messageId, actionId);
    if (!action) return;
    replaceAction(conversationId, messageId, actionId, cancelAiAction(action, new Date()));
  };

  const handleSend = useCallback(
    async (rawText?: string) => {
      const text = (rawText ?? input).trim();
      if (!text || sending) return;

      if (!isAiConfigured(settings.ai)) {
        setLocalError("Aucun modèle IA connecté. Renseignez un point de terminaison et un modèle dans les paramètres : aucune réponse n'est simulée.");
        return;
      }

      setLocalError(null);
      setInput('');

      let conversationId = activeConversation?.id ?? null;
      let existingMessages: ChatMessage[] = activeConversation?.messages ?? [];

      if (!conversationId) {
        conversationId = createConversation();
        existingMessages = [];
      }

      const userMessage: ChatMessage = {
        id: uid('msg'),
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
        mode: 'general',
      };
      addMessage(conversationId, userMessage);

      const lastSyncAt =
        readJSON<{ lastSyncAt?: string | null }>(`${STORAGE_KEYS.settings}.finary.connection`)?.lastSyncAt ?? null;
      const contextParts: string[] = [];
      if (shareFinance) contextParts.push(buildFinanceContext(finance, { lastSyncAt }));
      if (sharePersonal) contextParts.push(buildPersonalContext(events, tasks));
      const extraContext = contextParts.length > 0 ? contextParts.join('\n\n') : undefined;

      const requestMessages = buildChatRequestMessages([
        ...existingMessages.filter((message) => !message.error),
        userMessage,
      ]);

      const controller = new AbortController();
      abortRef.current = controller;
      setSending(true);

      try {
        const result = await requestAiChat(settings.ai, requestMessages, settings.assistantName, {
          extraContext,
          signal: controller.signal,
          tools: sharePersonal ? TOOL_DEFINITIONS : undefined,
        });
        let actions: AiAction[] | undefined;
        if (result.toolCalls.length > 0) {
          const now = new Date();
          const context = { tasks, events, now };
          actions = result.toolCalls.map(
            (call) => validateToolCall({ id: call.id, name: call.name, arguments: call.arguments }, context).action,
          );
        }
        const fallbackContent = actions && actions.length > 0 ? 'Voici l’action proposée. Confirmez-la pour l’appliquer, ou annulez-la.' : '';
        addMessage(conversationId, {
          id: uid('msg'),
          role: 'assistant',
          content: result.content || fallbackContent,
          createdAt: new Date().toISOString(),
          mode: 'general',
          actions,
        });
        updateAi({ status: 'connected', error: null, lastCheckedAt: new Date().toISOString() });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          addMessage(conversationId, {
            id: uid('msg'),
            role: 'assistant',
            content: 'Génération interrompue.',
            createdAt: new Date().toISOString(),
            mode: 'general',
            error: true,
          });
        } else {
          const detail = error instanceof AiError || error instanceof Error ? error.message : 'Erreur inconnue.';
          addMessage(conversationId, {
            id: uid('msg'),
            role: 'assistant',
            content: `**Erreur de génération.** ${detail}`,
            createdAt: new Date().toISOString(),
            mode: 'general',
            error: true,
          });
          updateAi({ status: 'error', error: detail, lastCheckedAt: new Date().toISOString() });
        }
      } finally {
        abortRef.current = null;
        setSending(false);
      }
    },
    [
      input,
      sending,
      settings.ai,
      settings.assistantName,
      shareFinance,
      sharePersonal,
      activeConversation,
      createConversation,
      addMessage,
      finance,
      events,
      tasks,
      setEvents,
      setTasks,
      updateAi,
    ],
  );

  const onTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      // On lit la valeur du champ directement : si l'utilisateur valide juste après
      // avoir tapé, l'état React peut ne pas encore être à jour.
      void handleSend(event.currentTarget.value);
    }
  };

  const showingEmpty = messages.length === 0 && !sending;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* En-tête : assistant unique */}
      <div className={clsx('shrink-0 border-b border-border/60', variant === 'panel' ? 'px-3 pb-2.5 pt-3 sm:px-4' : 'px-4 pb-3 pt-4 sm:px-5')}>
        <p className="text-[11px] leading-relaxed text-muted/85">
          Un seul assistant : il joint à votre message les données autorisées par les interrupteurs près de la zone de saisie.
        </p>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        className={clsx('min-h-0 flex-1 overflow-y-auto', variant === 'panel' ? 'px-3 py-4 sm:px-4' : 'px-4 py-5 sm:px-6')}
        aria-label="Messages de la conversation"
      >
        <span className="sr-only" role="status" aria-live="polite">
          {sending ? 'Génération de la réponse en cours.' : ''}
        </span>

        {showingEmpty ? (
          <div className="mx-auto flex h-full min-h-[320px] w-full max-w-xl flex-col items-center justify-center py-6 text-center">
            <div className="relative mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-accent/25 bg-accent/[0.08] shadow-glow-sm">
              <span className="absolute inset-0 -z-10 animate-ping-slow rounded-2xl bg-accent-bright/20" aria-hidden="true" />
              <LogoMark className="h-11 w-11" />
            </div>
            <h2 className="text-balance text-xl font-semibold tracking-tight text-ink">Comment puis-je vous aider ?</h2>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
              Posez une question, collez un texte ou choisissez une suggestion. Vos conversations restent enregistrées dans ce navigateur.
            </p>

            {!configured && (
              <div className="mt-5 w-full max-w-md rounded-2xl border border-amber-400/25 bg-amber-400/[0.055] px-4 py-3.5 text-left">
                <div className="flex items-start gap-2.5">
                  <AlertCircle size={17} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-amber-100">Aucun modèle IA connecté.</p>
                    <p className="mt-1 text-xs leading-relaxed text-amber-100/80">
                      {settings.assistantName} n’affiche jamais de fausse réponse. Connectez Ollama ou un backend compatible OpenAI pour commencer.
                    </p>
                    <Link to="/parametres?focus=ia" className="btn-secondary mt-3 !border-amber-400/30 !bg-amber-400/10 !px-3 !py-1.5 !text-xs !text-amber-100 hover:!bg-amber-400/20">
                      <Settings2 size={14} aria-hidden="true" />
                      Configurer l’IA
                    </Link>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-6 w-full">
              <p className="section-kicker mb-2.5">Suggestions</p>
              <div className="flex flex-col gap-2">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void handleSend(suggestion)}
                    disabled={sending}
                    className="group flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-white/[0.025] px-3.5 py-2.5 text-left text-[13px] leading-snug text-ink/85 transition-all duration-200 hover:border-accent/40 hover:bg-accent/[0.07] hover:text-ink disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent/50"
                  >
                    <span>{suggestion}</span>
                    <SendHorizontal size={14} className="shrink-0 text-muted transition-colors group-hover:text-accent-bright" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
            {messages.map((message) =>
              message.role === 'user' ? (
                <div key={message.id} className="flex justify-end">
                  <div className="max-w-[90%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-accent/25 bg-accent/[0.13] px-4 py-2.5 text-[13.5px] leading-relaxed text-ink sm:max-w-[85%]">
                    {message.content}
                  </div>
                </div>
              ) : (
                <div key={message.id} className="flex items-start gap-2.5 sm:gap-3">
                  <LogoMark className="mt-0.5 hidden h-8 w-8 shrink-0 sm:block" />
                  <div className="min-w-0 flex-1">
                    <div
                      className={clsx(
                        'rounded-2xl rounded-tl-md border px-4 py-3',
                        message.error ? 'border-negative/35 bg-negative/[0.07]' : 'border-border/70 bg-surface/80',
                      )}
                    >
                      {message.error && (
                        <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-negative">
                          <AlertCircle size={13} aria-hidden="true" />
                          Échec de la génération
                        </p>
                      )}
                      {message.content && <MarkdownContent content={message.content} />}
                      {message.actions && message.actions.length > 0 && (
                        <div className={clsx('space-y-2', message.content && 'mt-3')}>
                          {message.actions.map((action) => (
                            <ActionCard
                              key={action.id}
                              action={action}
                              onConfirm={() => handleConfirmAction(activeConversationId ?? '', message.id, action.id)}
                              onCancel={() => handleCancelAction(activeConversationId ?? '', message.id, action.id)}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 pl-1">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted/70">
                        {formatTime(message.createdAt)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyResponse(message)}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted transition-colors hover:bg-white/[0.06] hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
                        aria-label="Copier la réponse"
                      >
                        {copiedId === message.id ? <Check size={12} className="text-positive" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                        {copiedId === message.id ? 'Copié' : 'Copier'}
                      </button>
                    </div>
                  </div>
                </div>
              ),
            )}

            {sending && (
              <div className="flex items-start gap-2.5 sm:gap-3" aria-hidden="true">
                <LogoMark className="mt-0.5 hidden h-8 w-8 shrink-0 sm:block" />
                <div className="flex items-center gap-2 rounded-2xl rounded-tl-md border border-border/70 bg-surface/80 px-4 py-3.5">
                  <span className="flex items-center gap-1">
                    {[0, 1, 2].map((index) => (
                      <span
                        key={index}
                        className="h-1.5 w-1.5 animate-blink-dot rounded-full bg-accent-bright"
                        style={{ animationDelay: `${index * 0.16}s` }}
                      />
                    ))}
                  </span>
                  <span className="text-xs text-muted">Génération en cours…</span>
                </div>
              </div>
            )}

            {localError && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-400/[0.07] px-3.5 py-3 text-[13px] leading-relaxed text-amber-100" role="alert">
                <AlertCircle size={16} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />
                <p className="min-w-0 flex-1">
                  {localError}{' '}
                  <Link to="/parametres?focus=ia" className="font-semibold underline underline-offset-2 hover:text-white">
                    Ouvrir les paramètres IA
                  </Link>
                </p>
                <button type="button" onClick={() => setLocalError(null)} className="btn-icon h-6 w-6 shrink-0" aria-label="Masquer le message d’erreur">
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Zone de saisie */}
      <div className={clsx('shrink-0 border-t border-border/70 bg-surface/55 backdrop-blur-sm', variant === 'panel' ? 'px-3 pb-3 pt-3 sm:px-4' : 'px-4 pb-4 pt-3 sm:px-5')}>
        <div className="mx-auto w-full max-w-3xl">
          <div className="mb-2.5 grid gap-2 sm:grid-cols-2">
            <ContextSwitch
              checked={shareFinance}
              onChange={() => updateAi({ shareFinance: !shareFinance })}
              label="Partager mon patrimoine avec l’IA"
              hint="Totaux, positions, objectifs, opérations récentes"
            />
            <ContextSwitch
              checked={sharePersonal}
              onChange={() => updateAi({ sharePersonal: !sharePersonal })}
              label="Partager agenda et tâches"
              hint="Rendez-vous à venir et tâches ouvertes"
            />
          </div>
          <div className="flex items-end gap-2 rounded-2xl border border-border bg-card/90 p-2 shadow-inset transition-colors focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/15">
            <label htmlFor="chat-input" className="sr-only">
              Votre message
            </label>
            <textarea
              id="chat-input"
              ref={textareaRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onTextareaKeyDown}
              rows={1}
              placeholder={configured ? `Écrivez à ${settings.assistantName}…` : 'Configurez d’abord un modèle IA…'}
              className="max-h-[168px] min-h-[42px] flex-1 resize-none bg-transparent px-2 py-2.5 text-[14px] leading-relaxed text-ink placeholder:text-muted/55 focus:outline-none"
              aria-describedby="chat-hint"
            />
            {sending ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-negative/35 bg-negative/10 text-negative transition-all hover:bg-negative/20 active:scale-95 focus-visible:ring-2 focus-visible:ring-negative/50"
                aria-label="Arrêter la génération"
                title="Arrêter la génération"
              >
                <Square size={15} fill="currentColor" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!input.trim()}
                className="btn-primary h-10 w-10 shrink-0 !rounded-xl !px-0"
                aria-label="Envoyer le message"
                title="Envoyer le message"
              >
                <SendHorizontal size={17} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1">
            <p className="min-w-0 truncate text-[10px] text-muted/75">
              {configured ? (
                <span className="font-medium text-muted">{settings.ai.model}</span>
              ) : (
                'Aucun modèle configuré'
              )}
            </p>
            <p id="chat-hint" className="hidden text-[10px] text-muted/70 sm:block">
              Entrée pour envoyer · Maj+Entrée pour une nouvelle ligne
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
