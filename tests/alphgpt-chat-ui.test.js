import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as model from '../docs/js/systems/alphgpt.js';
import * as context from '../docs/js/systems/alphgpt-context.js';
import { mountAlphGPTChat } from '../docs/js/systems/alphgpt-chat-ui.js';

const html = readFileSync('docs/index.html', 'utf8');
const fault = process.env.CHAT_UI_NEGATIVE_FIXTURE;
const bots = () => [...document.querySelectorAll('.chat-msg-bot:not(.chat-typing)')].map(el => el.lastElementChild.textContent);
const users = () => [...document.querySelectorAll('.chat-msg-user')].map(el => el.lastElementChild.textContent);
function send(text, button = false) {
  const input = document.getElementById('alphgpt-input');
  input.value = text;
  if (button) document.getElementById('alphgpt-send').click();
  else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}
const settle = () => vi.advanceTimersByTimeAsync(1100);


beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
  window.closePanels = vi.fn();
  model.exitTerminalMode();
  if (fault === 'chip') {
    const add = HTMLElement.prototype.addEventListener;
    vi.spyOn(HTMLElement.prototype, 'addEventListener').mockImplementation(function(type, listener, options) {
      if (this.id === 'alphgpt-chips' && type === 'click') return;
      return add.call(this, type, listener, options);
    });
  }
  if (fault === 'language') {
    const ask = model.askAlphGPT;
    vi.spyOn(model, 'askAlphGPT').mockImplementation((text, ...rest) => ask(
      /trabajas/.test(text) ? 'what do you do?' : /contacto/.test(text) ? 'how can I contact you?' : text, ...rest));
  }
  if (fault === 'terminal') vi.spyOn(model, 'isTerminalMode').mockReturnValue(false);
  if (fault === 'order') {
    const timeout = globalThis.setTimeout;
    let replies = 0;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((callback, delay, ...args) =>
      timeout(callback, delay >= 600 && delay <= 1000 ? (++replies === 1 ? 1000 : 996) : delay, ...args));
  }
  mountAlphGPTChat();
});
afterEach(() => {
  model.exitTerminalMode();
  vi.clearAllTimers();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete window.closePanels;
});

describe('Chat DOM consumer', () => {
  const routing = [
    ['what do you do?', /GeoPagos/, /Alfredo's current role/],
    ['¿en qué trabajas?', /GeoPagos/, /El rol actual de Alfredo/],
    ['hablas español?', /Hablo español e inglés/, /Hablo español e inglés/],
    ['what skills does he have?', /Alfredo's core stack|React Native|Swift/, /Alfredo's core stack/],
    ['¿cómo lo contacto?', /alfredop88@me.com|Buenos Aires/, /Puedes contactar a Alfredo/],
  ];
  it.each(routing)('routes %s with its content and language', async (prompt, marker, language) => {
    expect(bots()).toHaveLength(1);
    send(prompt);
    expect(users()).toEqual([prompt]);
    await settle();
    expect(bots()).toHaveLength(2);
    expect(bots()[1]).toMatch(marker);
    expect(bots()[1]).toMatch(language);
    expect(document.getElementById('alphgpt-live').textContent).toBe('AlphGPT: ' + bots()[1]);
  });
  it('binds all four delegated chips to replies in the query language', async () => {
    const expectations = [
      ['What are his skills?', /Alfredo's core stack/],
      ['¿Cómo lo contacto?', /Puedes contactar a Alfredo:[\s\S]*alfredop88@me.com/],
      ['Tell me a joke', /programmers.*dark mode|SQL query|my computer/],
      ['¿Qué hay en el cuarto?', /Necesito que el juego esté cargado/],
    ];
    expect(document.querySelectorAll('.chat-chip')).toHaveLength(4);
    for (const [prompt, marker] of expectations) {
      const chip = [...document.querySelectorAll('.chat-chip')].find(el => el.dataset.prompt === prompt);
      // A nested target proves delegation through closest(), too.
      const child = document.createElement('span');
      chip.appendChild(child);
      child.click();
      await settle();
      expect(users().at(-1)).toBe(prompt);
      expect(bots().at(-1)).toMatch(marker);
    }
    expect(bots()).toHaveLength(5);
  });
  it('keeps typed and chip replies ordered despite unequal delays', async () => {
    vi.mocked(Math.random).mockReturnValueOnce(0.99).mockReturnValue(0);
    send('hello');
    document.querySelector('[data-prompt="What are his skills?"]').click();
    expect(users()).toEqual(['hello', 'What are his skills?']);
    await vi.advanceTimersByTimeAsync(995);
    expect(bots()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(105);
    expect(bots()).toHaveLength(3);
    expect(bots()[1]).toMatch(/Hello|Hey|Hi/);
    expect(bots()[2]).toMatch(/Alfredo's core stack/);
  });
  it('routes terminal commands through the shared model instance and echoes them', async () => {
    model.enterTerminalMode();
    send('hablas español?');
    await settle();
    expect(users()).toEqual(['> hablas español?']);
    expect(bots()[1]).toMatch(/Hablo español e inglés/);
    expect(model.getTerminalCommands().at(-1)).toBe('hablas español?');
    send('help');
    expect(bots().at(-1)).toMatch(/^\s*help\b/im);
    expect(bots().at(-1)).toMatch(/^\s*clear\b/im);
    expect(bots().at(-1)).toMatch(/^\s*exit\b/im);
    send('clear');
    expect(bots()).toEqual([]);
    expect(users()).toEqual([]);
    send('exit');
    expect(window.closePanels).toHaveBeenCalledOnce();
  });
  it('uses the current context provider identity for real room replies', async () => {
    const provider = new context.AlphGPTContextProvider({
      player: { position: { x: 0, z: 0 }, isMoving: false },
      room: { luluSpawn: { x: 2, z: 2 }, interactables: [{ type: 'desk', name: 'Amber desk' }] },
      input: {},
    });
    provider.update(1);
    send('what is in this room');
    await settle();
    expect(bots().at(-1)).toBe('This room contains: Amber desk.');
    provider.worldState.room.interactables = [];
    new context.AlphGPTContextProvider(provider.worldState).update(1);
  });
  it('uses send-button trimming, ignores empty input, and closes on Escape', async () => {
    send('   ', true);
    expect(users()).toEqual([]);
    send('  hello  ', true);
    expect(users()).toEqual(['hello']);
    await settle();
    const input = document.getElementById('alphgpt-input');
    input.focus();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(input);
    expect(window.closePanels).toHaveBeenCalledOnce();
  });
});
