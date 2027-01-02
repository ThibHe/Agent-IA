import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  AlertCircle,
  Check,
  Copy,
  LineChart,
  Search,
  SendHorizontal,
  Settings2,
  Sparkles,
  Square,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  AiError,
  buildChatRequestMessages,
  buildFinanceContext,
  buildPersonalContext,
  isAiConfigured,
  requestAiCompletion,
} from '../../lib/ai';
import { formatTime, uid } from '../../lib/format';
import { STORAGE_KEYS, readJSON } from '../../lib/storage';
import { AI_MODES, type AiMode, type ChatMessage } from '../../types';
import { LogoMark } from '../Logo';
import { MarkdownContent, copyToClipboard } from './Markdown';

const MODE_ORDER: AiMode[] = ['general', 'personnel', 'finance', 'recherche'];

const MODE_ICONS: Record<AiMode, LucideIcon> = {
  general: Sparkles,
  personnel: UserRound,
  finance: LineChart,
  recherche: Search,
};

const SUGGESTIONS: Record<AiMode, string[]> = {
  general: [
    'Aide-moi à organiser ma semaine en trois priorités.',
    'Explique-moi un concept simplement, avec un exemple.',
    "Rédige un plan clair pour un nouveau projet.",
  ],
  personnel: [
    "Quelles sont mes priorités aujourd'hui ?",
    'Prépare mon ordre du jour de demain.',
    'Propose un plan pour rattraper mes tâches en retard.',
  ],
  finance: [
    'Analyse la répartition de mon patrimoine.',
    'Explique ma performance en tenant compte des flux.',
    'Quels points de vigilance sur mon portefeuille ?',
  ],
  recherche: [
    'Construis un tableau comparatif pour deux options.',
    'Résume un texte que je vais coller.',
    'Aide-moi à préparer une recherche fiable sur un sujet.',
  ],
};

function ContextNote({ mode, shareFinance }: { mode: AiMode; shareFinance: boolean }) {
  return (
    <>
      {shareFinance ? (
        <span> Le résumé de votre patrimoine est joint à la requête.</span>
      ) : (
        <span> Le partage du patrimoine avec l’IA est désactivé dans les paramètres.</span>
      )}
      {mode === 'personnel' && <span> Un résumé de votre agenda et de vos tâches est aussi joint.</span>}
    </>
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
    conversations,
    activeConversationId,
    createConversation,
    addMessage,
    setConversationMode,
    toast,
  } = useApp();

  const activeConversation = conversations.find((conversation) => conversation.id === activeConversationId) ?? null;
  const messages = activeConversation?.messages ?? [];
  const configured = isAiConfigured(settings.ai);

  const [draftMode, setDraftMode] = useState<AiMode>(activeConversation?.mode ?? 'general');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Synchronise le mode quand on change de conversation.
  useEffect(() => {
    const current = conversations.find((conversation) => conversation.id === activeConversationId);
    if (current) setDraftMode(current.mode);
    else setDraftMode('general');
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

  const handleModeChange = (mode: AiMode) => {
    if (sending) return;
    setDraftMode(mode);
    if (activeConversation && activeConversation.mode !== mode) {
      setConversationMode(activeConversation.id, mode);
    }
  };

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

      const mode = draftMode;
      let conversationId = activeConversation?.id ?? null;
      let existingMessages: ChatMessage[] = activeConversation?.messages ?? [];

      if (!conversationId) {
        conversationId = createConversation(mode);
        existingMessages = [];
      } else if (activeConversation && activeConversation.mode !== mode) {
        setConversationMode(conversationId, mode);
      }

      const userMessage: ChatMessage = {
        id: uid('msg'),
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
        mode,
      };
      addMessage(conversationId, userMessage);

      const shareFinance = settings.ai.shareFinance !== false;
      const lastSyncAt =
        readJSON<{ lastSyncAt?: string | null }>(`${STORAGE_KEYS.settings}.finary.connection`)?.lastSyncAt ?? null;
      const contextParts: string[] = [];
      if (shareFinance) contextParts.push(buildFinanceContext(finance, { lastSyncAt }));
      if (mode === 'personnel') contextParts.push(buildPersonalContext(events, tasks));
      const extraContext = contextParts.length > 0 ? contextParts.join('\n\n') : undefined;

      const requestMessages = buildChatRequestMessages([
        ...existingMessages.filter((message) => !message.error),
        userMessage,
      ]);

      const controller = new AbortController();
      abortRef.current = controller;
      setSending(true);

      try {
        const content = await requestAiCompletion(settings.ai, mode, requestMessages, settings.assistantName, {
          extraContext,
          signal: controller.signal,
        });
        addMessage(conversationId, {
          id: uid('msg'),
          role: 'assistant',
          content,
          createdAt: new Date().toISOString(),
          mode,
        });
        updateAi({ status: 'connected', error: null, lastCheckedAt: new Date().toISOString() });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          addMessage(conversationId, {
            id: uid('msg'),
            role: 'assistant',
            content: 'Génération interrompue.',
            createdAt: new Date().toISOString(),
            mode,
            error: true,
          });
        } else {
          const detail = error instanceof AiError || error instanceof Error ? error.message : 'Erreur inconnue.';
          addMessage(conversationId, {
            id: uid('msg'),
            role: 'assistant',
            content: `**Erreur de génération.** ${detail}`,
            createdAt: new Date().toISOString(),
            mode,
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
      draftMode,
      activeConversation,
      createConversation,
      setConversationMode,
      addMessage,
      finance,
      events,
      tasks,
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
      {/* Sélecteur de mode */}
      <div className={clsx('shrink-0 border-b border-border/60', variant === 'panel' ? 'px-3 pb-2.5 pt-3 sm:px-4' : 'px-4 pb-3 pt-4 sm:px-5')}>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Mode de l’assistant">
          {MODE_ORDER.map((mode) => {
            const Icon = MODE_ICONS[mode];
            const isActive = draftMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => handleModeChange(mode)}
                disabled={sending}
                aria-pressed={isActive}
                title={AI_MODES[mode].description}
                className={clsx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition-all duration-200 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent/50', isActive ? 'border-accent/60 bg-accent/15 text-ink shadow-glow-sm' : 'border-border bg-white/[0.03] text-muted hover:border-accent/35 hover:text-ink')}
              >
                <Icon size={13} strokeWidth={2} aria-hidden="true" />
                {AI_MODES[mode].label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted/85">
          {AI_MODES[draftMode].description}
          <ContextNote mode={draftMode} shareFinance={settings.ai.shareFinance !== false} />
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
              <p className="section-kicker mb-2.5">Suggestions · {AI_MODES[draftMode].label}</p>
              <div className="flex flex-col gap-2">
                {SUGGESTIONS[draftMode].map((suggestion) => (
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
                      <MarkdownContent content={message.content} />
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 pl-1">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted/70">
                        {AI_MODES[message.mode].label} · {formatTime(message.createdAt)}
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
                <>
                  <span className="font-medium text-muted">{settings.ai.model}</span> · {AI_MODES[draftMode].label}
                </>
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
