// 预览侧栏右键「复制」：复用资产卡右键菜单的定位 / 关闭 / 键盘导航，
// 只往里塞一条复制项。左键仍走各元素自己的打开行为（链接 / 源码 / 关键词搜索）。
import {createContextMenu,copyText} from './card-context-menu.js';
import {icon} from './icon-set.js';

export function bindPreviewCopyMenu(dialog, notify = () => {}) {
  if (!dialog || dialog.dataset.copyMenuReady) return;
  dialog.dataset.copyMenuReady = '1';

  const menu = createContextMenu({
    icon,
    notify,
    buildItems: el => {
      const value = el?.dataset?.pvCopy || '';
      if (!value) return null;
      const label = el.dataset.pvLabel || '内容';
      return {
        title: value.length > 48 ? `${value.slice(0, 48)}…` : value,
        items: [{
          icon: 'copy',
          label: '复制',
          hint: `复制${label}`,
          run: () => copyText(value).then(ok => notify(ok ? `${label}已复制` : '复制失败，请手动复制')),
        }],
      };
    },
  });

  // 元素级监听先于 document 上的卡片菜单冒泡：命中的是预览内容就自己接手，
  // 别让卡片菜单把右键抢走（它是全局 document 监听）。
  dialog.addEventListener('contextmenu', event => {
    const el = event.target.closest?.('[data-pv-copy]');
    if (!el || !dialog.contains(el)) return;
    event.preventDefault();
    event.stopPropagation();
    menu.open(el, event.clientX, event.clientY);
  });
}
