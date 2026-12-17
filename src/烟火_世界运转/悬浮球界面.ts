import { useHost } from './host';
import { pinia } from './pinia';
import { 层序, 悬浮球直径 } from './主题';
import 悬浮球界面 from './悬浮球界面.vue';
import { createApp } from 'vue';

const SRCDOC = `<!DOCTYPE html><html><head><style>*,*::before,*::after{box-sizing:border-box;}html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent;}body:focus,html:focus{outline:none;}</style></head><body></body></html>`;

function copyStylesTo(nestedDoc: Document) {
  const existing = new Set([...nestedDoc.head.querySelectorAll('style')].map(s => s.textContent));
  document.head.querySelectorAll('style').forEach(s => {
    if (s.textContent && !existing.has(s.textContent)) nestedDoc.head.appendChild(s.cloneNode(true));
  });
}

$(() => {
  const app = createApp(悬浮球界面).use(pinia);
  if (!document.getElementById('yh-orb-force-style')) {
    const style = document.createElement('style');
    style.id = 'yh-orb-force-style';
    style.textContent = 'iframe[script_id]{border:none!important;outline:none!important;box-shadow:none!important;background:transparent!important;}iframe[script_id]:focus,iframe[script_id]:focus-visible,iframe[script_id]:focus-within{outline:none!important;}';
    document.head.appendChild(style);
  }
  const $app = $('<iframe>')
    .attr({ script_id: useHost().vars.scriptId(), frameborder: 0, tabindex: -1, srcdoc: SRCDOC })
    .css({
      position: 'fixed', left: '0px', top: '0px',
      width: `${悬浮球直径}px`, height: `${悬浮球直径}px`,
      border: 'none', outline: 'none', boxShadow: 'none',
      pointerEvents: 'none', zIndex: String(层序.球iframe),
    })
    .appendTo('body');
  const styleCopyTimers: Array<ReturnType<typeof window.setTimeout>> = [];
  const clearStyleCopyTimers = () => {
    while (styleCopyTimers.length > 0) window.clearTimeout(styleCopyTimers.pop());
  };
  $app.on('load', () => {
    const nestedDoc = ($app[0] as HTMLIFrameElement).contentDocument;
    if (!nestedDoc) return;
    copyStylesTo(nestedDoc);
    app.mount(nestedDoc.body);
    $app[0].style.pointerEvents = 'auto';
    clearStyleCopyTimers();
    styleCopyTimers.push(
      window.setTimeout(() => copyStylesTo(nestedDoc), 300),
      window.setTimeout(() => copyStylesTo(nestedDoc), 1200),
    );
  });
  $(window).on('pagehide', () => {
    clearStyleCopyTimers();
    app.unmount();
    $app.remove();
    document.getElementById('yh-orb-force-style')?.remove();
    try {
      const pdoc = window.parent !== window ? window.parent.document : null;
      if (pdoc) {
        ['yh-toast-style', 'yh-toast-stack', 'yh-toast-anchor'].forEach(id => pdoc.getElementById(id)?.remove());
      }
    } catch { /* 忽略父文档清理异常 */ }
  });
});
