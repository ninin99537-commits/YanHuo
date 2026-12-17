import { useHost } from './host';
import { pinia } from './pinia';
import { 层序, 悬浮球直径 } from './主题';
import 悬浮球界面 from './悬浮球界面.vue';
import { createApp } from 'vue';

const SRCDOC = `<!DOCTYPE html><html><head><style>*,*::before,*::after{box-sizing:border-box;}html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent;}body:focus,html:focus{outline:none;}</style></head><body></body></html>`;

function copyStylesTo(nestedDoc: Document) {
  const existing = new Set([...nestedDoc.head.querySelectorAll('style')].map(s => s.textContent));
  document.head.querySelectorAll('style').forEach(s => {
    const 文本 = s.textContent ?? '';
    if (!文本 || existing.has(文本)) return;
    // 原生扩展与酒馆共用同一个 document.head：只搬烟火自己的样式，别把别的扩展/酒馆主题样式搬进面板 iframe。
    const 是烟火样式 = s.id.startsWith('yh-') || 文本.includes('.yh-') || 文本.includes('yhToast');
    if (是烟火样式) nestedDoc.head.appendChild(s.cloneNode(true));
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
  $app.on('load', () => {
    const nestedDoc = ($app[0] as HTMLIFrameElement).contentDocument;
    if (!nestedDoc) return;
    copyStylesTo(nestedDoc);
    app.mount(nestedDoc.body);
    $app[0].style.pointerEvents = 'auto';
    window.setTimeout(() => copyStylesTo(nestedDoc), 300);
    window.setTimeout(() => copyStylesTo(nestedDoc), 1200);
  });
  $(window).on('pagehide', () => {
    app.unmount();
    $app.remove();
    const 文档们 = new Set<Document>([document]);
    try { if (window.parent !== window) 文档们.add(window.parent.document); } catch { /* 忽略跨域父文档 */ }
    for (const doc of 文档们) {
      try {
        doc.getElementById('yh-orb-force-style')?.remove();
        ['yh-toast-style', 'yh-toast-stack', 'yh-toast-anchor'].forEach(id => doc.getElementById(id)?.remove());
      } catch { /* 忽略清理异常 */ }
    }
  });
});
