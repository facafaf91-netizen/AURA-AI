#!/usr/bin/env sh
set -eu
if [ ! -f .env ]; then
  echo "Create .env first: cp .env.example .env, then set a strong AURA_PASSWORD."
  exit 1
fi
docker compose --profile https up -d --build
echo "Waiting for Ollama container..."
sleep 5
docker compose exec ollama ollama pull qwen3:4b
echo "AURA AI is running on port 3000. Put it behind HTTPS before public use."
