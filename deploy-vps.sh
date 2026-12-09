#!/usr/bin/env sh
set -eu
if [ ! -f .env ]; then
  echo "Create .env first: cp .env.example .env, then set AURA_PASSWORD and (for Groq) GROQ_API_KEY."
  exit 1
fi
docker compose --profile https up -d --build
if [ "${AURA_PROVIDER:-groq}" = "ollama" ]; then
  echo "Waiting for Ollama container..."
  sleep 5
  docker compose exec ollama ollama pull "${AURA_MODEL:-qwen3:4b}"
else
  echo "Using Groq API; no local model download is required."
fi
echo "AURA AI is running behind Caddy HTTPS. Check your DNS and https://your-domain."
