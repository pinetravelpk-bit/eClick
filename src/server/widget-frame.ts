import { randomBytes } from 'node:crypto';
import { WIDGET_KEY, widgetConfig } from './widget';

/**
 * The chat window a visitor sees. It is one small self-contained HTML document served by this app and
 * shown inside a frame on the customer's website, so:
 *  - the browser, not our code, decides which sites may show it (frame-ancestors lists the allowed sites);
 *  - the host page cannot read or restyle the conversation, and this document loads nothing from anywhere else;
 *  - every piece of text is written with textContent, so a message can never run as markup or script.
 */

const HEX = /^[0-9a-f]{6}$/i;
const DEFAULT_ACCENT = '2438d6';

/** Black or white text, whichever reads better on the accent colour (WCAG relative luminance). */
function textOn(hex: string) {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.36 ? '#15171c' : '#ffffff';
}

/** The chat window's own words. The employee's replies are not translated here: it answers in the visitor's language. */
const TEXTS = {
  en: {
    assistant: 'AI assistant',
    close: 'Close chat',
    conversation: 'Conversation',
    yourMessage: 'Your message',
    placeholder: 'Type your message',
    send: 'Send',
    footer: 'You are chatting with an AI assistant. A team member may join the conversation.',
    teamMember: 'Team member',
    source: 'Source: ',
    writing: 'Writing a reply…',
    human: 'A team member has been asked to help and will reply here.',
    closed: 'This conversation was closed. Send a message to start a new one.',
    gone: 'The earlier conversation is no longer available. Send your message again to start a new one.',
    fast: 'You are sending messages very quickly. Please wait a moment and try again.',
    failed: 'Your message could not be sent. Please try again.',
    offline: 'Your message could not be sent. Check your connection and try again.',
    unavailable: 'Chat is unavailable right now. Please try again later.',
    loadFailed: 'Chat could not be loaded. Check your connection and try again.',
    chatWith: 'Chat with {name}',
    notAvailable: 'This chat is not available.',
  },
  ur: {
    assistant: 'اے آئی اسسٹنٹ',
    close: 'چیٹ بند کریں',
    conversation: 'گفتگو',
    yourMessage: 'آپ کا پیغام',
    placeholder: 'اپنا پیغام لکھیں',
    send: 'بھیجیں',
    footer: 'آپ ایک اے آئی اسسٹنٹ سے بات کر رہے ہیں۔ ٹیم کا کوئی رکن بھی گفتگو میں شامل ہو سکتا ہے۔',
    teamMember: 'ٹیم کا رکن',
    source: 'ماخذ: ',
    writing: 'جواب لکھا جا رہا ہے…',
    human: 'ٹیم کے ایک رکن سے مدد کی درخواست کی گئی ہے، وہ یہیں جواب دیں گے۔',
    closed: 'یہ گفتگو بند کر دی گئی ہے۔ نئی گفتگو کے لیے پیغام بھیجیں۔',
    gone: 'پچھلی گفتگو اب دستیاب نہیں۔ نئی گفتگو کے لیے اپنا پیغام دوبارہ بھیجیں۔',
    fast: 'آپ بہت تیزی سے پیغامات بھیج رہے ہیں۔ تھوڑا انتظار کر کے دوبارہ کوشش کریں۔',
    failed: 'آپ کا پیغام نہیں بھیجا جا سکا۔ دوبارہ کوشش کریں۔',
    offline: 'آپ کا پیغام نہیں بھیجا جا سکا۔ اپنا کنکشن دیکھ کر دوبارہ کوشش کریں۔',
    unavailable: 'چیٹ اس وقت دستیاب نہیں۔ بعد میں دوبارہ کوشش کریں۔',
    loadFailed: 'چیٹ لوڈ نہیں ہو سکی۔ اپنا کنکشن دیکھ کر دوبارہ کوشش کریں۔',
    chatWith: '{name} سے چیٹ',
    notAvailable: 'یہ چیٹ دستیاب نہیں۔',
  },
} as const;
export type WidgetLocale = keyof typeof TEXTS;

/** The frame's language: the embed snippet's choice, otherwise the visitor's browser language. English unless that is Urdu. */
export function widgetLocale(requested?: string | null, acceptLanguage?: string | null): WidgetLocale {
  if (requested === 'ur' || requested === 'en') return requested;
  return /^\s*ur\b/i.test(acceptLanguage ?? '') ? 'ur' : 'en';
}

const STYLE = `
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{font:15px/1.5 ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,'Noto Naskh Arabic','Noto Sans Arabic',Arial,sans-serif;color:#15171c;background:#fff;display:flex;flex-direction:column;-webkit-font-smoothing:antialiased}
[dir=rtl] body{line-height:1.8}
header{display:flex;align-items:center;gap:10px;padding:12px 14px;background:var(--accent);color:var(--on-accent);box-shadow:0 1px 0 rgba(0,0,0,.08)}
header .avatar{flex:none;width:38px;height:38px;border-radius:12px;display:grid;place-items:center;font-weight:700;font-size:16px;background:rgba(127,127,127,.28);position:relative}
header .avatar::after{content:'';position:absolute;inset-inline-end:-2px;bottom:-2px;width:11px;height:11px;border-radius:50%;background:#35c27a;border:2px solid var(--accent)}
header .who{min-width:0;flex:1}
header h1{font-size:15px;font-weight:600;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
header p{margin:1px 0 0;font-size:12px;opacity:.85}
header button{flex:none;width:36px;height:36px;border:0;border-radius:10px;background:transparent;color:inherit;font-size:22px;line-height:1;cursor:pointer}
header button:hover{background:rgba(127,127,127,.25)}
#log{flex:1;overflow-y:auto;padding:16px 14px;display:flex;flex-direction:column;gap:8px;background:#f6f4ee;background-image:radial-gradient(rgba(21,23,28,.05) 1px,transparent 1px);background-size:16px 16px}
.msg{max-width:86%;padding:9px 13px;border-radius:16px;white-space:pre-wrap;overflow-wrap:anywhere;animation:in .18s ease-out}
.msg.assistant,.msg.team{align-self:flex-start;background:#fff;border:1px solid #e2ded2;border-end-start-radius:5px;box-shadow:0 1px 2px rgba(21,23,28,.05)}
.msg.visitor{align-self:flex-end;background:var(--accent);color:var(--on-accent);border-end-end-radius:5px}
.msg.pending{opacity:.6}
.msg.typing{opacity:1;padding:13px 14px;display:flex;gap:4px}
.msg.typing i{width:6px;height:6px;border-radius:50%;background:#8a909c;animation:dot 1.2s infinite}
.msg.typing i:nth-child(2){animation-delay:.15s}
.msg.typing i:nth-child(3){animation-delay:.3s}
.msg .label{display:block;font-size:11px;font-weight:600;color:#5b6270;margin-bottom:2px}
.msg .src{display:block;margin-top:6px;padding-top:6px;border-top:1px dashed #e2ded2;font-size:11px;color:#5b6270}
#status{margin:0;padding:0 14px;font-size:12px;color:#5b6270;background:#f6f4ee;min-height:0}
#status:not(:empty){padding:6px 14px 8px}
#status.error{color:#b93424}
form{display:flex;align-items:flex-end;gap:8px;padding:10px;border-top:1px solid #e2ded2;background:#fff}
textarea{flex:1;min-width:0;resize:none;height:44px;max-height:120px;padding:10px 14px;border:1px solid #c9c5b8;border-radius:22px;font:inherit;font-size:16px;color:inherit;background:#fff}
textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(127,127,127,.18)}
form button{flex:none;width:44px;height:44px;border:0;border-radius:50%;background:var(--accent);color:var(--on-accent);cursor:pointer;display:grid;place-items:center;transition:transform .12s}
form button:not(:disabled):active{transform:scale(.94)}
form button svg{width:20px;height:20px}
[dir=rtl] form button svg{transform:scaleX(-1)}
form button:disabled,textarea:disabled{opacity:.55;cursor:not-allowed}
:focus-visible{outline:2px solid #15171c;outline-offset:2px}
header :focus-visible{outline-color:currentColor}
footer{padding:0 12px 9px;font-size:11px;line-height:1.4;color:#5b6270;background:#fff;text-align:center}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@keyframes in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes dot{0%,60%,100%{opacity:.3;transform:none}30%{opacity:1;transform:translateY(-2px)}}
@media (prefers-reduced-motion:reduce){.msg,.msg.typing i{animation:none}}
`;

const SCRIPT = `
(function () {
  var key = document.body.getAttribute('data-key');
  var T = JSON.parse(document.getElementById('texts').textContent);
  var translated = document.documentElement.lang !== 'en';
  var api = '/api/v1/widget/' + key;
  var storeKey = 'wf-widget:' + key;
  var log = document.getElementById('log');
  var form = document.getElementById('form');
  var input = document.getElementById('input');
  var sendButton = document.getElementById('send');
  var statusLine = document.getElementById('status');
  var title = document.getElementById('title');
  var avatar = document.getElementById('avatar');
  var closeButton = document.getElementById('close');
  var state = { conversationId: null, visitorToken: null };
  var shown = 0;          // how many stored messages are already on screen
  var busy = false;
  var available = false;

  function load() {
    try {
      var saved = JSON.parse(sessionStorage.getItem(storeKey) || 'null');
      if (saved && saved.conversationId && saved.visitorToken) state = saved;
    } catch (e) {}
  }
  function save() {
    try {
      if (state.conversationId) sessionStorage.setItem(storeKey, JSON.stringify(state));
      else sessionStorage.removeItem(storeKey);
    } catch (e) {}
  }
  function setStatus(text, isError) {
    statusLine.textContent = text || '';
    statusLine.className = isError ? 'error' : '';
  }
  function bubble(from, text, sources, pending) {
    var el = document.createElement('div');
    el.className = 'msg ' + from + (pending ? ' pending' : '');
    el.setAttribute('data-from', from);
    // A message is shown in its own direction, whatever the language of the window.
    el.setAttribute('dir', 'auto');
    if (from === 'team') {
      var label = document.createElement('span');
      label.className = 'label';
      label.textContent = T.teamMember;
      el.appendChild(label);
    }
    el.appendChild(document.createTextNode(text));
    if (sources && sources.length) {
      var src = document.createElement('span');
      src.className = 'src';
      // The source line is the window's own wording, so it follows the window's direction, not the message's.
      src.setAttribute('dir', document.documentElement.dir);
      src.textContent = T.source + sources.join(', ');
      el.appendChild(src);
    }
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }
  function typing() {
    var el = document.createElement('div');
    el.className = 'msg assistant pending typing';
    el.setAttribute('role', 'status');
    for (var i = 0; i < 3; i++) el.appendChild(document.createElement('i'));
    var label = document.createElement('span');
    label.className = 'sr';
    label.textContent = T.writing;
    el.appendChild(label);
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }
  function clearPending() {
    var pending = log.querySelectorAll('.pending');
    for (var i = 0; i < pending.length; i++) pending[i].remove();
  }
  function clearConversation() {
    var stored = log.querySelectorAll('[data-stored]');
    for (var i = 0; i < stored.length; i++) stored[i].remove();
    shown = 0;
  }
  // The stored transcript only ever grows, so showing it means appending what is new.
  function render(messages) {
    clearPending();
    for (var i = shown; i < messages.length; i++) {
      bubble(messages[i].from, messages[i].text, messages[i].sources).setAttribute('data-stored', '1');
    }
    shown = messages.length;
  }
  function describe(status) {
    if (status === 'human') setStatus(T.human);
    else if (status === 'closed') setStatus(T.closed);
    else setStatus('');
    // The status line takes room from the conversation: keep the newest message in view.
    log.scrollTop = log.scrollHeight;
  }
  function call(method, path, body) {
    var headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (state.visitorToken) headers['X-Visitor-Token'] = state.visitorToken;
    return fetch(api + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, credentials: 'omit', cache: 'no-store' })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (payload) {
          return { ok: response.ok, status: response.status, data: payload.data, error: payload.error };
        });
      });
  }
  function setEnabled(on) {
    available = on;
    input.disabled = !on;
    sendButton.disabled = !on;
  }

  function refresh() {
    if (!state.conversationId || busy || document.hidden) return;
    call('GET', '/conversations/' + state.conversationId).then(function (result) {
      if (busy) return;
      if (result.status === 404) { state = { conversationId: null, visitorToken: null }; save(); return; }
      if (!result.ok) return;
      render(result.data.messages);
      describe(result.data.status);
    }).catch(function () {});
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var text = input.value.trim();
    if (!text || busy || !available) return;
    busy = true;
    sendButton.disabled = true;
    input.value = '';
    setStatus('');
    bubble('visitor', text, null, true);
    typing();
    call('POST', '/messages', { message: text, conversationId: state.conversationId || undefined, visitorToken: state.visitorToken || undefined })
      .then(function (result) {
        if (!result.ok) {
          clearPending();
          input.value = text;
          if (result.status === 404 && state.conversationId) {
            state = { conversationId: null, visitorToken: null }; save(); clearConversation();
            setStatus(T.gone, true);
          } else if (result.status === 429) setStatus(T.fast, true);
          // The server explains refusals in English; another language gets the general wording.
          else setStatus((!translated && result.error && result.error.message) || T.failed, true);
          return;
        }
        var data = result.data;
        if (data.restarted || data.conversationId !== state.conversationId) clearConversation();
        state.conversationId = data.conversationId;
        if (data.visitorToken) state.visitorToken = data.visitorToken;
        save();
        render(data.messages);
        describe(data.status);
      })
      .catch(function () {
        clearPending();
        input.value = text;
        setStatus(T.offline, true);
      })
      .then(function () {
        busy = false;
        sendButton.disabled = !available;
        input.focus();
      });
  });

  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  });

  function close() { window.parent.postMessage({ type: 'wf-widget-close' }, '*'); }
  if (window.parent !== window) {
    closeButton.hidden = false;
    closeButton.addEventListener('click', close);
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape') close(); });
  }

  load();
  setEnabled(false);
  call('GET', '/config').then(function (result) {
    if (!result.ok || !result.data || !result.data.available) {
      setStatus(T.unavailable, true);
      return;
    }
    title.textContent = result.data.name;
    avatar.textContent = (result.data.name.replace(/^AI\\s+/i, '').charAt(0) || 'A').toUpperCase();
    document.title = T.chatWith.replace('{name}', result.data.name);
    if (result.data.greeting) bubble('assistant', result.data.greeting);
    setEnabled(true);
    refresh();
    setInterval(refresh, 6000);
    if (window.parent === window) input.focus();
  }).catch(function () {
    setStatus(T.loadFailed, true);
  });
})();
`;

const page = (body: string, nonce: string, accent: string, locale: WidgetLocale, key = '') => `<!doctype html>
<html lang="${locale}" dir="${locale === 'ur' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Chat</title>
<style nonce="${nonce}">:root{--accent:#${accent};--on-accent:${textOn(accent)}}${STYLE}</style>
</head>
<body data-key="${key}">
${body}
</body>
</html>`;

const CHAT = (nonce: string, locale: WidgetLocale) => {
  const text = TEXTS[locale];
  // "<" cannot end the data block early: it is written as an escape that JSON reads back as "<".
  const data = JSON.stringify(text).replace(/</g, '\\u003c');
  return `<header>
  <span class="avatar" id="avatar" aria-hidden="true">A</span>
  <div class="who"><h1 id="title">Chat</h1><p>${text.assistant}</p></div>
  <button type="button" id="close" aria-label="${text.close}" hidden>&times;</button>
</header>
<div id="log" role="log" aria-live="polite" aria-label="${text.conversation}"></div>
<p id="status" role="status"></p>
<form id="form">
  <label class="sr" for="input">${text.yourMessage}</label>
  <textarea id="input" name="message" maxlength="1000" placeholder="${text.placeholder}" autocomplete="off" dir="auto" required></textarea>
  <button type="submit" id="send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg><span class="sr">${text.send}</span></button>
</form>
<footer>${text.footer}</footer>
<script type="application/json" id="texts" nonce="${nonce}">${data}</script>
<script nonce="${nonce}">${SCRIPT}</script>`;
};

export type FrameResponse = { status: number; headers: Record<string, string>; body: string };

/**
 * Builds the frame for a widget key. `accent` is an optional 6-digit hex colour from the embed snippet.
 * Unknown or switched-off keys get a 404 that no site may frame.
 */
export async function renderWidgetFrame(key: string, accent?: string | null, locale: WidgetLocale = 'en'): Promise<FrameResponse> {
  const nonce = randomBytes(16).toString('base64');
  const colour = accent && HEX.test(accent) ? accent.toLowerCase() : DEFAULT_ACCENT;
  const base = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  };
  const policy = (ancestors: string) =>
    [
      "default-src 'none'",
      `script-src 'nonce-${nonce}'`,
      `style-src 'nonce-${nonce}'`,
      "connect-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors ${ancestors}`,
    ].join('; ');

  const widget = WIDGET_KEY.test(key) ? await widgetConfig(key).catch(() => null) : null;
  if (!widget) {
    return {
      status: 404,
      headers: { ...base, 'Content-Security-Policy': policy("'none'"), 'X-Frame-Options': 'DENY' },
      body: page(`<p id="status" class="error" role="status">${TEXTS[locale].notAvailable}</p>`, nonce, colour, locale),
    };
  }
  // Origins were validated when they were saved (scheme://host[:port] only), so they are safe in a header.
  const ancestors = ["'self'", ...widget.origins].join(' ');
  return { status: 200, headers: { ...base, 'Content-Security-Policy': policy(ancestors) }, body: page(CHAT(nonce, locale), nonce, colour, locale, key) };
}
