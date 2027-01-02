# Backend JARVIS (Finary + façade Gemini) pour Google Cloud Run.
# Aucun secret n'est intégré à l'image : tout passe par des variables d'environnement.

FROM oven/bun:1-alpine

WORKDIR /app

COPY backend/finary-server.ts ./backend/finary-server.ts
COPY backend/finary-store.ts ./backend/finary-store.ts
COPY backend/google-auth.ts ./backend/google-auth.ts
COPY backend/ai-limits.ts ./backend/ai-limits.ts
COPY backend/sync-store.ts ./backend/sync-store.ts

# Cloud Run envoie le trafic sur $PORT (8080 par défaut).
ENV PORT=8080
ENV HOST=0.0.0.0
ENV JARVIS_DATA_DIR=/app/backend/.data

RUN mkdir -p /app/backend/.data && chown -R bun:bun /app

USER bun

EXPOSE 8080

CMD ["bun", "run", "backend/finary-server.ts"]
