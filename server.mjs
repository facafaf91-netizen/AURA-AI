import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const AUTH_USER = process.env.AURA_USER || 'aura';
const AUTH_PASSWORD = process.env.AURA_PASSWORD || '';

if (process.env.NODE_ENV === 'production' && AUTH_PASSWORD.length < 16) {
  console.error('В production задайте AURA_PASSWORD длиной не менее 16 символов.');
  process.exit(1);
}
const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_API_URL = (process.env.GROQ_API_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const AI_PROVIDER = (process.env.AURA_PROVIDER || (GROQ_API_KEY ? 'groq' : 'ollama')).toLowerCase();
const DEFAULT_MODEL = AI_PROVIDER === 'groq' ? GROQ_MODEL : (process.env.AURA_MODEL || 'qwen3:4b');
const MAX_BODY = 1_500_000;

const SYSTEM_PROMPTS = {
  assistant: 'Ты AURA — полезный, честный и дружелюбный ИИ-ассистент. Отвечай на языке пользователя. Объясняй понятно, структурируй сложные темы и не выдумывай факты. Если не знаешь ответа, прямо скажи об этом. Для кода давай рабочие примеры и указывай, куда их поместить.',
  coder: 'Ты AURA — опытный full-stack разработчик и инженер. Помогай проектировать, писать, отлаживать и объяснять код. Предлагай практичные решения, учитывай безопасность, называй файлы и команды. Не выдавай непроверенный код за протестированный. Отвечай на языке пользователя.',
  tutor: 'Ты AURA — терпеливый преподаватель. Объясняй от простого к сложному, приводи наглядные примеры, проверяй понимание и не перегружай ответ. Если пользователь ошибается, мягко объясняй почему. Отвечай на языке пользователя.',
  creative: 'Ты AURA — творческий партнёр для идей, сценариев, концептов и дизайна. Предлагай оригинальные варианты, избегай банальностей и развивай замысел пользователя. Отвечай на языке пользователя.'
};

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

function isAuthorized(req) {
  if (!AUTH_PASSWORD) return true;
  const header = req.headers.authorization || '';
  const match = /^Basic\s+(.+)$/i.exec(header);
  if (!match) return false;
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0) return false;
    const username = decoded.slice(0, separator);
    const password = decoded.slice(separator + 1);
    const actualUser = Buffer.from(username);
    const expectedUser = Buffer.from(AUTH_USER);
    const actualPassword = Buffer.from(password);
    const expectedPassword = Buffer.from(AUTH_PASSWORD);
    const userOkay = actualUser.length === expectedUser.length && timingSafeEqual(actualUser, expectedUser);
    const passwordOkay = actualPassword.length === expectedPassword.length && timingSafeEqual(actualPassword, expectedPassword);
    return userOkay && passwordOkay;
  } catch {
    return false;
  }
}

function requireAuthentication(req, res) {
  if (isAuthorized(req)) return true;
  res.writeHead(401, {
    'WWW-Authenticate': 'Basic realm="AURA AI", charset="UTF-8"',
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end('Для доступа к AURA AI требуется пароль.');
  return false;
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('Слишком большой запрос.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('Некорректный JSON в запросе.');
  }
}

async function getAIStatus() {
  if (AI_PROVIDER === 'groq') {
    if (!GROQ_API_KEY) {
      return { connected: false, provider: 'groq', models: [], defaultModel: DEFAULT_MODEL, error: 'Добавьте GROQ_API_KEY в переменные окружения сервера.' };
    }
    try {
      const response = await fetch(`${GROQ_API_URL}/models`, {
        headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) throw new Error(`Groq вернул HTTP ${response.status}`);
      const data = await response.json();
      return {
        connected: true,
        provider: 'groq',
        models: (data.data || []).filter((model) => model.active !== false).map((model) => ({
          name: model.id,
          size: 0,
          parameterSize: ''
        })),
        defaultModel: DEFAULT_MODEL
      };
    } catch (error) {
      return { connected: false, provider: 'groq', models: [], defaultModel: DEFAULT_MODEL, error: error.message || 'Не удалось связаться с Groq.' };
    }
  }

  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`, {
      signal: AbortSignal.timeout(2500)
    });
    if (!response.ok) throw new Error(`Ollama вернул HTTP ${response.status}`);
    const data = await response.json();
    return {
      connected: true,
      provider: 'ollama',
      models: (data.models || []).map((model) => ({
        name: model.name,
        size: model.size || 0,
        parameterSize: model.details?.parameter_size || ''
      })),
      defaultModel: DEFAULT_MODEL
    };
  } catch (error) {
    return {
      connected: false,
      provider: 'ollama',
      models: [],
      defaultModel: DEFAULT_MODEL,
      error: error.message || 'Не удалось связаться с Ollama.'
    };
  }
}
async function serveStatic(req, res, pathname) {
  let requestedPath;
  try {
    requestedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { error: 'Некорректный путь.' });
    return;
  }
  if (requestedPath === '/') requestedPath = '/index.html';
  const filePath = path.resolve(PUBLIC_DIR, `.${requestedPath}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    sendJson(res, 403, { error: 'Доступ запрещён.' });
    return;
  }
  try {
    const content = await fs.promises.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(content);
  } catch {
    sendJson(res, 404, { error: 'Файл не найден.' });
  }
}

async function handleChat(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (error) {
    sendJson(res, 400, { error: error.message });
    return;
  }

  const model = typeof body.model === 'string' ? body.model.trim() : DEFAULT_MODEL;
  if (!/^[\w./:-]{1,120}$/.test(model)) {
    sendJson(res, 400, { error: 'Недопустимое имя модели.' });
    return;
  }
  const mode = Object.hasOwn(SYSTEM_PROMPTS, body.mode) ? body.mode : 'assistant';
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 30) {
    sendJson(res, 400, { error: 'История диалога должна содержать от 1 до 30 сообщений.' });
    return;
  }

  const messages = body.messages
    .filter((item) => item && ['user', 'assistant'].includes(item.role) && typeof item.content === 'string')
    .map((item) => ({ role: item.role, content: item.content.slice(0, 30_000) }))
    .filter((item) => item.content.trim().length > 0);

  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    sendJson(res, 400, { error: 'Последнее сообщение должно быть сообщением пользователя.' });
    return;
  }

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let upstream;
  try {
    const providerMessages = [{ role: 'system', content: SYSTEM_PROMPTS[mode] }, ...messages];
    const isGroq = AI_PROVIDER === 'groq';
    upstream = await fetch(isGroq ? `${GROQ_API_URL}/chat/completions` : `${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(isGroq ? { Authorization: `Bearer ${GROQ_API_KEY}` } : {})
      },
      body: JSON.stringify(isGroq ? {
        model,
        stream: true,
        messages: providerMessages,
        temperature: mode === 'coder' ? 0.35 : 0.7,
        max_completion_tokens: 4096
      } : {
        model,
        stream: true,
        messages: providerMessages,
        options: { temperature: mode === 'coder' ? 0.35 : 0.7, num_ctx: 8192 }
      }),
      signal: controller.signal
    });
  } catch (error) {
    sendJson(res, 503, {
      error: 'Не удалось связаться с выбранным ИИ-провайдером. Проверьте его настройки и доступность.',
      details: error.message
    });
    return;
  }

  if (!upstream.ok) {
    let details = '';
    try { details = (await upstream.text()).slice(0, 1200); } catch { /* ignore */ }
    sendJson(res, upstream.status, {
      error: 'ИИ-провайдер не смог запустить выбранную модель. Проверьте API-ключ и имя модели.',
      details
    });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff'
  });

  const emit = (event) => {
    if (!res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  try {
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let payload = line.trim();
        if (AI_PROVIDER === 'groq') {
          if (!payload.startsWith('data:')) continue;
          payload = payload.slice(5).trim();
          if (payload === '[DONE]') {
            emit({ type: 'done', model });
            continue;
          }
        }
        let chunk;
        try { chunk = JSON.parse(payload); } catch { continue; }
        if (chunk.error) {
          emit({ type: 'error', error: chunk.error.message || chunk.error });
          continue;
        }
        const token = AI_PROVIDER === 'groq'
          ? chunk.choices?.[0]?.delta?.content
          : chunk.message?.content;
        if (token) emit({ type: 'token', token });
        if (AI_PROVIDER === 'groq' && chunk.choices?.[0]?.finish_reason) {
          emit({ type: 'done', model: chunk.model || model });
        } else if (chunk.done) {
          emit({
            type: 'done',
            model: chunk.model || model,
            totalDuration: chunk.total_duration || null,
            evalCount: chunk.eval_count || null
          });
        }
      }
    }
    if (buffer.trim() && AI_PROVIDER !== 'groq') {
      try {
        const chunk = JSON.parse(buffer);
        if (chunk.message?.content) emit({ type: 'token', token: chunk.message.content });
        if (chunk.done) emit({ type: 'done', model: chunk.model || model, evalCount: chunk.eval_count || null });
      } catch { /* incomplete final line */ }
    }
    emit({ type: 'end' });
    res.end();
  } catch (error) {
    if (!controller.signal.aborted && !res.destroyed) {
      emit({ type: 'error', error: error.message || 'Поток ответа прервался.' });
      res.end();
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  if (req.method === 'GET' && url.pathname === '/healthz') {
    sendJson(res, 200, { status: 'ok' });
    return;
  }
  if (!requireAuthentication(req, res)) return;
  if (req.method === 'GET' && url.pathname === '/api/health') {
    const status = await getAIStatus();
    sendJson(res, 200, { app: 'AURA AI', ...status });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/chat') {
    await handleChat(req, res);
    return;
  }
  if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
    await serveStatic(req, res, url.pathname);
    return;
  }
  sendJson(res, 404, { error: 'Маршрут не найден.' });
});

server.listen(PORT, HOST, () => {
  console.log('\n  AURA AI запущен');
  console.log(`  Откройте: http://localhost:${PORT}`);
  if (AUTH_PASSWORD) console.log(`  Защита паролем: включена (пользователь ${AUTH_USER})`);
  console.log(`  Провайдер: ${AI_PROVIDER === 'groq' ? 'Groq API' : 'Ollama (локально)'}`);
  if (AI_PROVIDER === 'groq') console.log(`  Groq model: ${DEFAULT_MODEL}`);
  else console.log(`  Ollama:   ${OLLAMA_URL}`);
  console.log(`  Модель по умолчанию: ${DEFAULT_MODEL}\n`);
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
