/* Markdown + LaTeX rendering. Raw HTML from the model is escaped; KaTeX runs only on closed
 * math spans and its output is cached, so re-rendering a streaming answer stays cheap. */
(function (root) {
  'use strict';
  const G = root.Ganita = root.Ganita || {};
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cache = new Map();
  const CACHE_MAX = 800;

  function katexHtml(tex, display) {
    const k = (display ? 'D' : 'I') + tex;
    let h = cache.get(k);
    if (h !== undefined) return h;
    try {
      h = root.katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: 'html' });
    } catch { h = '<code>' + esc(tex) + '</code>'; }
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(k, h);
    return h;
  }

  let configured = false;
  function setup() {
    if (configured || !root.marked) return;
    configured = true;
    root.marked.use({
      gfm: true, breaks: false,
      renderer: {
        html({ text }) { return esc(text); },
        image({ href, text }) { return esc(text || href || ''); },
        link({ href, tokens }) {
          const label = this.parser.parseInline(tokens);
          if (!/^(https?:|mailto:)/i.test(href || '')) return label;
          return '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
        },
        code({ text, lang }) {
          const l = esc((lang || '').split(/\s/)[0]);
          return '<div class="code"><div class="code-h"><span>' + (l || 'code') + '</span><button class="copy-code" type="button">Copy</button></div><pre><code>' + esc(text) + '</code></pre></div>';
        }
      }
    });
  }

  // code fences / inline code are kept intact; math is extracted to placeholders before markdown.
  const RE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)|(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?=\S)(?:\\.|[^$\\\n])+?(?<=\S)\$(?!\d))/g;

  function markdown(src) {
    setup();
    const math = [];
    const text = String(src || '').replace(RE, (m, code, mth) => {
      if (code) return code;
      let display = false, tex;
      if (mth.startsWith('$$')) { display = true; tex = mth.slice(2, -2); }
      else if (mth.startsWith('\\[')) { display = true; tex = mth.slice(2, -2); }
      else if (mth.startsWith('\\(')) tex = mth.slice(2, -2);
      else tex = mth.slice(1, -1);
      math.push(katexHtml(tex.trim(), display));
      return 'GNTMATH' + (math.length - 1) + 'X';
    });
    let html;
    try { html = root.marked.parse(text); } catch { html = '<p>' + esc(text) + '</p>'; }
    if (math.length) html = html.replace(/GNTMATH(\d+)X/g, (_, i) => math[+i] || '');
    return html;
  }

  G.render = { markdown, esc };
})(typeof globalThis !== 'undefined' ? globalThis : this);
