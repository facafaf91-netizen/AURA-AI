const $ = (selector) => document.querySelector(selector);
const STORAGE_KEY = 'aura-ai-chats-v1';
const MODE_KEY = 'aura-ai-mode-v1';
const DEFAULT_MODEL = 'qwen3:4b';

let chats = loadChats();
let activeChatId = chats[0]?.id || null;
let currentMode = localStorage.getItem(MODE_KEY) || 'assistant';
let isGenerating = false;
let activeController = null;
let toastTimer = null;
let modelNames = [];
let lastConnectionState = null;

function uid() { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`; }
function loadChats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((chat) => chat && Array.isArray(chat.messages)) : [];
  } catch { return []; }
}
function saveChats() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(chats.slice(0, 80))); }
  catch { showToast('Не удалось сохранить историю. Возможно, заполнено хранилище браузера.'); }
}
function currentChat() { return chats.find((chat) => chat.id === activeChatId) || null; }
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function formatMessage(value) {
  let safe = escapeHtml(value || '');
  const blocks = [];
  safe = safe.replace(/```([\w+-]*)\n?([\s\S]*?)```/g, (_match, language, code) => {
    const index = blocks.length;
    blocks.push(`<pre><code>${code.trimEnd()}</code></pre>`);
    return `@@CODE${index}@@`;
  });
  safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  safe = safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  safe = safe.replace(/^### (.+)$/gm, '<strong>$1</strong>');
  safe = safe.replace(/^## (.+)$/gm, '<strong>$1</strong>');
  safe = safe.replace(/\n/g, '<br>');
  return safe.replace(/@@CODE(\d+)@@/g, (_match, index) => blocks[Number(index)] || '');
}
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
function newChat() {
  if (isGenerating) stopGeneration();
  const chat = { id: uid(), title: 'Новый диалог', createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  chats.unshift(chat);
  activeChatId = chat.id;
  saveChats();
  render();
  $('#messageInput').focus();
  closeMobileSidebar();
}
function deleteChat(id) {
  chats = chats.filter((chat) => chat.id !== id);
  if (activeChatId === id) activeChatId = chats[0]?.id || null;
  saveChats();
  render();
}
function titleFromMessage(text) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 34 ? `${clean.slice(0, 34)}…` : clean || 'Новый диалог';
}
function renderSidebar() {
  const list = $('#chatList');
  if (!chats.length) {
    list.innerHTML = '<div class="history-empty">Здесь появятся ваши диалоги</div>';
    return;
  }
  list.innerHTML = chats.map((chat) => `
    <div class="chat-item ${chat.id === activeChatId ? 'active' : ''}" data-chat-id="${escapeHtml(chat.id)}">
      <span class="chat-item-icon">◌</span><span class="chat-item-title">${escapeHtml(chat.title || 'Новый диалог')}</span>
      <button class="delete-chat" data-delete-chat="${escapeHtml(chat.id)}" title="Удалить диалог" aria-label="Удалить диалог">×</button>
    </div>`).join('');
}
function renderMessages() {
  const chat = currentChat();
  const welcome = $('#welcomeScreen');
  const messages = $('#messages');
  const hasMessages = Boolean(chat?.messages.length);
  welcome.style.display = hasMessages ? 'none' : 'flex';
  messages.innerHTML = '';
  if (!hasMessages) return;
  for (const message of chat.messages) {
    const isUser = message.role === 'user';
    const row = document.createElement('article');
    row.className = `message-row ${isUser ? 'user' : 'assistant'}`;
    const content = isUser ? escapeHtml(message.content).replace(/\n/g, '<br>') : formatMessage(message.content);
    row.innerHTML = `
      <div class="message-avatar">${isUser ? 'Я' : 'A'}</div>
      <div class="message-content">
        <div class="message-meta"><span class="message-name">${isUser ? 'Вы' : 'AURA'}</span><span class="message-time">${new Date(message.createdAt || Date.now()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</span></div>
        <div class="message-body">${content || (message.pending ? '<span class="typing-indicator"><i></i><i></i><i></i></span>' : '')}</div>
        ${!isUser && message.content ? '<div class="message-actions"><button data-copy-message="' + escapeHtml(message.id) + '">Копировать</button></div>' : ''}
      </div>`;
    messages.appendChild(row);
  }
  requestAnimationFrame(() => { $('#conversationArea').scrollTop = $('#conversationArea').scrollHeight; });
}
function render() {
  const chat = currentChat();
  renderSidebar();
  renderMessages();
  $('#topTitle').textContent = chat?.title || 'Новый диалог';
  $('#exportChat').disabled = !chat?.messages.length;
  $('#exportChat').style.opacity = chat?.messages.length ? '1' : '.35';
}
function updateMode() {
  document.querySelectorAll('.mode-button').forEach((button) => {
    button.classList.toggle('active', button.dataset.mode === currentMode);
  });
}
async function refreshHealth() {
  const pill = $('#connectionPill');
  const text = $('#connectionText');
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    const data = await response.json();
    modelNames = (data.models || []).map((model) => model.name);
    pill.classList.toggle('connected', data.connected);
    pill.classList.toggle('disconnected', !data.connected);
    text.textContent = data.connected ? 'ИИ подключён' : 'ИИ не подключён';
    renderModelSelect(data.models || [], data.defaultModel || DEFAULT_MODEL);
    if (!data.connected && lastConnectionState !== false) showToast(data.provider === 'groq' ? 'Проверьте GROQ_API_KEY на сервере.' : 'Запустите Ollama и установите языковую модель.');
    lastConnectionState = data.connected;
  } catch {
    pill.classList.add('disconnected');
    text.textContent = 'Сервер недоступен';
    if (lastConnectionState !== false) showToast('Не удалось проверить подключение к AURA AI.');
    lastConnectionState = false;
  }
}
function renderModelSelect(models, defaultModel) {
  const select = $('#modelSelect');
  const previous = select.value;
  const names = models.map((item) => item.name);
  if (!names.length) {
    select.innerHTML = `<option value="${escapeHtml(defaultModel)}">${escapeHtml(defaultModel)} · не установлена</option>`;
    return;
  }
  select.innerHTML = names.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
  select.value = names.includes(previous) ? previous : (names.includes(defaultModel) ? defaultModel : names[0]);
}
function updateComposerState() {
  const input = $('#messageInput');
  $('#charCount').textContent = `${input.value.length} / 30000`;
  $('#sendButton').classList.toggle('stop', isGenerating);
  $('#sendButton').innerHTML = isGenerating ? '<span>■</span>' : '<span>↑</span>';
  $('#sendButton').setAttribute('aria-label', isGenerating ? 'Остановить генерацию' : 'Отправить сообщение');
}
function resizeInput() {
  const input = $('#messageInput');
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  updateComposerState();
}
async function sendMessage(textFromSuggestion) {
  if (isGenerating) return;
  const input = $('#messageInput');
  const text = (textFromSuggestion ?? input.value).trim();
  if (!text) return;
  if (!modelNames.length) {
    showToast('Сначала установите и запустите Ollama с моделью.');
    return;
  }
  if (!activeChatId || !currentChat()) {
    const chat = { id: uid(), title: titleFromMessage(text), createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
    chats.unshift(chat);
    activeChatId = chat.id;
  }
  const chat = currentChat();
  if (!chat.messages.length) chat.title = titleFromMessage(text);
  chat.messages.push({ id: uid(), role: 'user', content: text, createdAt: Date.now() });
  const assistantMessage = { id: uid(), role: 'assistant', content: '', createdAt: Date.now(), pending: true };
  chat.messages.push(assistantMessage);
  chat.updatedAt = Date.now();
  input.value = '';
  resizeInput();
  isGenerating = true;
  activeController = new AbortController();
  updateComposerState();
  saveChats();
  render();

  try {
    const recentMessages = chat.messages.slice(-24).filter((message) => !message.pending).map(({ role, content }) => ({ role, content }));
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: $('#modelSelect').value || DEFAULT_MODEL, mode: currentMode, messages: recentMessages }),
      signal: activeController.signal
    });
    if (!response.ok) {
      let error = {};
      try { error = await response.json(); } catch { /* ignore */ }
      throw new Error(error.error || `Ошибка сервера: ${response.status}`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let shouldRender = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';
      for (const eventBlock of events) {
        const line = eventBlock.split('\n').find((part) => part.startsWith('data: '));
        if (!line) continue;
        let event;
        try { event = JSON.parse(line.slice(6)); } catch { continue; }
        if (event.type === 'token') {
          assistantMessage.content += event.token;
          assistantMessage.pending = false;
          shouldRender = true;
        } else if (event.type === 'error') {
          throw new Error(event.error || 'Ошибка генерации.');
        }
      }
      if (shouldRender) {
        shouldRender = false;
        renderMessages();
      }
    }
    if (!assistantMessage.content.trim()) assistantMessage.content = 'Модель завершила ответ без текста. Попробуйте задать вопрос ещё раз.';
    assistantMessage.pending = false;
  } catch (error) {
    assistantMessage.pending = false;
    if (error.name === 'AbortError') {
      if (!assistantMessage.content) assistantMessage.content = 'Генерация остановлена.';
    } else {
      assistantMessage.content = assistantMessage.content ? `${assistantMessage.content}\n\n_Поток прерван: ${error.message}_` : `Не удалось получить ответ: ${error.message}`;
      showToast(error.message);
    }
  } finally {
    isGenerating = false;
    activeController = null;
    chat.updatedAt = Date.now();
    saveChats();
    updateComposerState();
    render();
  }
}
function stopGeneration() {
  if (activeController) activeController.abort();
}
function exportChat() {
  const chat = currentChat();
  if (!chat?.messages.length) return;
  const text = `# ${chat.title}\n\n` + chat.messages.map((message) => `**${message.role === 'user' ? 'Вы' : 'AURA'}**\n\n${message.content}`).join('\n\n---\n\n');
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${(chat.title || 'aura-dialog').replace(/[^\p{L}\p{N}-]+/gu, '-').slice(0, 45)}.md`;
  anchor.click();
  URL.revokeObjectURL(url);
}
function closeMobileSidebar() { $('#sidebar').classList.remove('open'); }

$('#newChatButton').addEventListener('click', newChat);
$('#openSidebar').addEventListener('click', () => $('#sidebar').classList.add('open'));
$('#closeSidebar').addEventListener('click', closeMobileSidebar);
$('#chatList').addEventListener('click', (event) => {
  const deleteButton = event.target.closest('[data-delete-chat]');
  if (deleteButton) { event.stopPropagation(); deleteChat(deleteButton.dataset.deleteChat); return; }
  const item = event.target.closest('[data-chat-id]');
  if (item) { if (isGenerating) stopGeneration(); activeChatId = item.dataset.chatId; render(); closeMobileSidebar(); }
});
$('#clearHistory').addEventListener('click', () => $('#confirmModal').classList.remove('hidden'));
$('#cancelClear').addEventListener('click', () => $('#confirmModal').classList.add('hidden'));
$('#confirmClear').addEventListener('click', () => {
  if (isGenerating) stopGeneration();
  chats = []; activeChatId = null; saveChats(); render();
  $('#confirmModal').classList.add('hidden'); showToast('История очищена.');
});
$('#confirmModal').addEventListener('click', (event) => { if (event.target.id === 'confirmModal') $('#confirmModal').classList.add('hidden'); });
$('#composerForm').addEventListener('submit', (event) => {
  event.preventDefault();
  if (isGenerating) stopGeneration(); else sendMessage();
});
$('#messageInput').addEventListener('input', resizeInput);
$('#messageInput').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!isGenerating) sendMessage(); }
});
document.querySelectorAll('.mode-button').forEach((button) => button.addEventListener('click', () => {
  currentMode = button.dataset.mode;
  localStorage.setItem(MODE_KEY, currentMode);
  updateMode();
}));
document.querySelectorAll('.suggestion-card').forEach((button) => button.addEventListener('click', () => sendMessage(button.dataset.prompt)));
$('#messages').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-copy-message]');
  if (!button) return;
  const message = currentChat()?.messages.find((item) => item.id === button.dataset.copyMessage);
  if (!message) return;
  try { await navigator.clipboard.writeText(message.content); showToast('Ответ скопирован.'); }
  catch { showToast('Браузер не разрешил копирование.'); }
});
$('#exportChat').addEventListener('click', exportChat);
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); newChat(); }
  if (event.key === 'Escape') closeMobileSidebar();
});

updateMode();
render();
refreshHealth();
setInterval(refreshHealth, 12000);
