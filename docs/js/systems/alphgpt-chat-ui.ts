import { askAlphGPT, processTerminalCommand, isTerminalMode } from './alphgpt.js';
import { getAlphGPTContext } from './alphgpt-context.js';

/** Mount the chat listeners after the panel markup is present. */
export function mountAlphGPTChat(): void {
  const messagesEl = document.getElementById('alphgpt-messages')!;
  const inputEl = document.getElementById('alphgpt-input') as HTMLInputElement;
  const sendBtn = document.getElementById('alphgpt-send')!;
  const liveEl = document.getElementById('alphgpt-live');
  let lastIntent: string | null = null;
  let nextReplyAt = 0;

  function announce(text: string) {
    if (!liveEl) return;
    liveEl.textContent = '';
    requestAnimationFrame(() => { liveEl.textContent = text; });
  }

  function appendMsg(text: string, isUser: boolean, shouldAnnounce = !isUser) {
    const div = document.createElement('div');
    div.className = 'chat-msg ' + (isUser ? 'chat-msg-user' : 'chat-msg-bot');
    const meta = document.createElement('div');
    meta.className = 'chat-msg-meta';
    meta.textContent = isUser ? 'You' : 'AlphGPT';
    div.appendChild(meta);
    const body = document.createElement('div');
    body.textContent = text;
    div.appendChild(body);
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    if (shouldAnnounce) announce('AlphGPT: ' + text);
  }

  function showTyping() {
    const div = document.createElement('div');
    div.className = 'chat-msg chat-msg-bot chat-typing';
    div.id = 'alphgpt-typing';
    div.setAttribute('aria-hidden', 'true');
    div.innerHTML = '<div class="chat-typing-dot"></div><div class="chat-typing-dot"></div><div class="chat-typing-dot"></div>';
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    announce('AlphGPT is typing');
  }

  function removeTyping() {
    const el = document.getElementById('alphgpt-typing');
    if (el) el.remove();
  }

  function sendMessage(text: string) {
    const context = getAlphGPTContext();

    if (isTerminalMode()) {
      const result = processTerminalCommand(text, lastIntent, context);
      if (result.type === 'exit') {
        window.closePanels();
        return;
      }
      if (result.type === 'clear') {
        messagesEl.innerHTML = '';
        inputEl.value = '';
        return;
      }
      appendMsg('> ' + text, true);
      inputEl.value = '';
      if (result.text) appendMsg(result.text, false);
      lastIntent = result.intent;
      return;
    }

    appendMsg(text, true);
    inputEl.value = '';
    showTyping();
    const now = Date.now();
    nextReplyAt = Math.max(now + 600 + Math.random() * 400, nextReplyAt + 1);
    setTimeout(() => {
      removeTyping();
      const result = askAlphGPT(text, lastIntent, context);
      appendMsg(result.text, false);
      lastIntent = result.intent;
    }, nextReplyAt - now);
  }

  function handleSend() {
    const text = inputEl.value.trim();
    if (!text) return;
    sendMessage(text);
  }

  document.getElementById('alphgpt-chips')!.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('.chat-chip');
    if (!chip) return;
    sendMessage(chip.dataset.prompt!);
  });


  sendBtn.addEventListener('click', handleSend);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSend();
    if (e.key === 'Escape') {
      e.preventDefault();
      inputEl.blur();
      window.closePanels();
    }
  });

  appendMsg("Hi, I'm AlphGPT — Alfredo's assistant. Ask me about his skills, experience, projects, or how to reach him. I also speak Spanish.", false, false);
}
