// ---------------------------------------------------------------------------
// Limites de contexte envoyé à Gemini (fonctions pures, testables).
//
// Règles :
// - le message système est plafonné à 20 000 caractères (pour lui seul) ;
// - un message ordinaire est plafonné à 8 000 caractères ;
// - le total envoyé est plafonné à 40 000 caractères ;
// - le message système et la dernière question sont TOUJOURS conservés ;
// - l'historique est ensuite ajouté du plus récent au plus ancien.
// ---------------------------------------------------------------------------

export const AI_MAX_SYSTEM_CHARS = 20_000;
export const AI_MAX_MESSAGE_CHARS = 8_000;
export const AI_MAX_TOTAL_CHARS = 40_000;

export interface AiInputMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GeminiContentOut {
  role: 'user' | 'model';
  parts: { text: string }[];
}

export interface PreparedAiInput {
  systemText: string;
  contents: GeminiContentOut[];
  /** Vrai si au moins un message ou caractère a été retiré. */
  truncated: boolean;
}

export function prepareGeminiInput(messages: AiInputMessage[]): PreparedAiInput {
  let truncated = false;

  // Message système : 20 000 caractères au total, pour lui seul.
  const systemRaw = messages
    .filter((message) => message.role === 'system')
    .map((message) => {
      if (message.content.length > AI_MAX_SYSTEM_CHARS) truncated = true;
      return message.content.slice(0, AI_MAX_SYSTEM_CHARS);
    })
    .join('\n\n');
  const systemText = systemRaw.slice(0, AI_MAX_SYSTEM_CHARS);
  if (systemText.length < systemRaw.length) truncated = true;

  const others = messages
    .map((message, index) => ({ ...message, index }))
    .filter((message) => message.role !== 'system' && message.content.length > 0);

  let remaining = Math.max(0, AI_MAX_TOTAL_CHARS - systemText.length);
  const selected = new Map<number, string>();

  // Dernière question (dernier message utilisateur) : toujours conservée.
  let questionPosition = -1;
  for (let position = others.length - 1; position >= 0; position -= 1) {
    if (others[position].role === 'user') {
      questionPosition = position;
      break;
    }
  }

  if (questionPosition >= 0) {
    const question = others[questionPosition];
    const available = Math.min(AI_MAX_MESSAGE_CHARS, remaining);
    const text = question.content.slice(0, available);
    if (text.length < question.content.length) truncated = true;
    if (text) {
      selected.set(questionPosition, text);
      remaining -= text.length;
    }

    // Historique : du message le plus récent au plus ancien.
    for (let position = others.length - 1; position >= 0; position -= 1) {
      if (position === questionPosition) continue;
      if (remaining <= 0) {
        truncated = true;
        break;
      }
      const message = others[position];
      const allowed = Math.min(AI_MAX_MESSAGE_CHARS, remaining);
      const piece = message.content.slice(0, allowed);
      if (piece.length < message.content.length) truncated = true;
      if (piece) {
        selected.set(position, piece);
        remaining -= piece.length;
      }
    }
  }

  // Rétablit l'ordre chronologique pour Gemini.
  const contents: GeminiContentOut[] = [...selected.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([position, text]) => ({
      role: others[position].role === 'assistant' ? ('model' as const) : ('user' as const),
      parts: [{ text }],
    }));

  return { systemText, contents, truncated };
}
