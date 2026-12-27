/*!
 * Workforce AI website chat — loader.
 *
 * Paste the snippet from the employee's "Website chat" tab into your site:
 *   <script src="https://YOUR-APP/widget.js" data-key="wk_..." async></script>
 * Optional attributes: data-color="#0f766e" (button and header colour), data-position="left".
 *
 * This file only adds a button. The chat itself runs in a frame served by the app, so it cannot read
 * your page and your page cannot read the chat. Nothing is shown unless the app confirms that this site
 * is on the employee's list of allowed websites.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || window.__workforceWidget) return;
  var key = script.getAttribute('data-key') || '';
  if (!/^wk_[A-Za-z0-9_-]{32}$/.test(key)) {
    console.warn('[Workforce AI] Chat not shown: the script tag has no valid data-key.');
    return;
  }
  window.__workforceWidget = true;

  var base = new URL(script.src, location.href).origin;
  var colour = (script.getAttribute('data-color') || '').replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(colour)) colour = '2438d6';
  var side = script.getAttribute('data-position') === 'left' ? 'left' : 'right';

  function textOn(hex) {
    var parts = [0, 2, 4].map(function (i) {
      var c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2] > 0.36 ? '#15171c' : '#ffffff';
  }

  fetch(base + '/api/v1/widget/' + key + '/config', { credentials: 'omit', cache: 'no-store' })
    .then(function (response) { return response.ok ? response.json() : null; })
    .then(function (payload) {
      if (!payload || !payload.data || !payload.data.available) {
        console.warn('[Workforce AI] Chat not shown: it is switched off or the employee is not active.');
        return;
      }
      if (document.body) mount(payload.data);
      else document.addEventListener('DOMContentLoaded', function () { mount(payload.data); });
    })
    .catch(function () {
      console.warn('[Workforce AI] Chat not shown: this website (' + location.origin + ') is not on the allowed list for this chat, or the app could not be reached.');
    });

  function mount(config) {
    var host = document.createElement('div');
    host.setAttribute('data-workforce-widget', '');
    // A shadow root keeps the page's styles away from the button, and ours away from the page.
    var root = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent =
      ':host{all:initial}' +
      '.launcher{position:fixed;bottom:20px;' + side + ':20px;z-index:2147483000;width:56px;height:56px;border:0;border-radius:50%;' +
      'background:#' + colour + ';color:' + textOn(colour) + ';cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25);display:grid;place-items:center}' +
      '.launcher:focus-visible{outline:3px solid #15171c;outline-offset:3px}' +
      '.launcher svg{width:26px;height:26px}' +
      '.panel{position:fixed;bottom:88px;' + side + ':20px;z-index:2147483000;width:380px;max-width:calc(100vw - 40px);height:560px;max-height:calc(100vh - 108px);' +
      'border:0;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.28);background:#fff;overflow:hidden}' +
      '.panel[hidden]{display:none}' +
      '.panel iframe{width:100%;height:100%;border:0;display:block}' +
      '@media (max-width:480px){.panel{inset:0;width:100%;max-width:none;height:100%;max-height:none;border-radius:0}.open .launcher{display:none}}';
    var wrap = document.createElement('div');
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'launcher';
    button.setAttribute('aria-label', 'Open chat with ' + config.name);
    button.setAttribute('aria-expanded', 'false');
    button.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>';
    var panel = document.createElement('div');
    panel.className = 'panel';
    panel.hidden = true;
    var frame = null;

    function setOpen(open) {
      if (open && !frame) {
        frame = document.createElement('iframe');
        frame.title = 'Chat with ' + config.name;
        frame.src = base + '/widget/' + key + '?c=' + colour;
        frame.setAttribute('referrerpolicy', 'no-referrer');
        panel.appendChild(frame);
      }
      panel.hidden = !open;
      wrap.className = open ? 'open' : '';
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
      button.setAttribute('aria-label', (open ? 'Close chat with ' : 'Open chat with ') + config.name);
      if (open) frame.focus();
      else button.focus();
    }

    button.addEventListener('click', function () { setOpen(panel.hidden); });
    window.addEventListener('message', function (event) {
      // Only the chat frame itself may ask to be closed.
      if (!frame || event.origin !== base || event.source !== frame.contentWindow) return;
      if (event.data && event.data.type === 'wf-widget-close') setOpen(false);
    });

    wrap.appendChild(panel);
    wrap.appendChild(button);
    root.appendChild(style);
    root.appendChild(wrap);
    document.body.appendChild(host);
  }
})();
