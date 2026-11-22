// 全局「点空白就收」：原生弹窗不该逼用户去找那个 × 或按 Esc。
//
// 浏览器对 <dialog> 只给了 Esc，点遮罩默认什么都不做 —— 这里统一补上。
//  · 只处理最上层那个模态框：弹窗里再开的小确认框关掉，不会连带关掉父弹窗。
//  · 用盒子矩形判内/外，而不是只看 event.target：弹窗自带 padding 时，点在盒子
//    里的留白不该被当成「点外面」。
//  · 想强制保留的弹窗加 data-stay-open（例如正在跑不可中断的进度）。
// 自定义浮层（导出菜单 / 分类抽屉 / 预览信息面板）各自在自己的模块里按同样思路
// 绑定，因为它们关闭时要同步 aria-expanded 与内部状态。
const MODAL_SELECTOR = 'dialog[open]';
const OPT_OUT = 'data-stay-open';

const insideRect = (rect, x, y) =>
  x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

const boundDocs = new WeakSet();

/** 点击遮罩关闭原生弹窗。只挂一次，可重复调用。 */
export function setupDialogBackdropDismiss(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.addEventListener || boundDocs.has(doc)) return;
  boundDocs.add(doc);

  doc.addEventListener(
    'click',
    (event) => {
      // 不区分 :modal：非模态的 .show() 弹窗（如动作卡）同样该点外面就收。
      const open = [...doc.querySelectorAll(MODAL_SELECTOR)]
        .filter((dialog) => !dialog.hasAttribute(OPT_OUT));
      if (!open.length) return;
      const top = open[open.length - 1];
      // 非模态弹窗（.show()）没有遮罩，点到的会是下面的节点；模态框点遮罩时
      // target 就是 dialog 本身 —— 两种都统一走「矩形 + 是否在内容里」判断。
      const owner = event.target?.closest?.('dialog');
      if (owner && owner !== top) return; // 点在父弹窗里，不该关掉上面的小窗
      if (event.target !== top && top.contains(event.target)) return;
      const rect = top.getBoundingClientRect();
      if (insideRect(rect, event.clientX, event.clientY)) return;
      // 和浏览器 Esc 同一条路：先发 cancel，允许「正在保存 / 正在迁移」的弹窗自己拦下。
      const allowed = top.dispatchEvent(new Event('cancel', { cancelable: true }));
      if (!allowed) return;
      // close() 会派发 close 事件，等在外面的 Promise / 清理逻辑照常走。
      if (typeof top.close === 'function') top.close();
      // 极简 DOM 实现里 close() 可能是个空壳，兜底把 open 摘掉。
      if (top.hasAttribute('open')) top.removeAttribute('open');
    },
    true
  );
}
