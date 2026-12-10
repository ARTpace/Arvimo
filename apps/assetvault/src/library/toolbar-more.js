// 命令条右侧那颗「⋯」：把导入 / 扫描 / 合集 / 标签 / 清除筛选收进一层。
//
// 为什么要有它：命令条改成三分区（左筛 · 中类型 · 右排序视图）之后，右侧只放得下
// 「排序 · 条数 · 视图」三件。其余动作不是没用，是频率低，平铺会把排序和视图挤到边缘。
// 按钮本身留在 #local-toolbar 里、id 全部不变，所以各处既有绑定不用改一行。
export function initToolbarMore(doc = document) {
  const wrap = doc.querySelector('#tb-more');
  const btn = doc.querySelector('#tb-more-btn');
  const pop = doc.querySelector('#tb-more-pop');
  if (!wrap || !btn || !pop) return { close() {} };

  const close = () => {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
  };

  btn.addEventListener('click', event => {
    event.stopPropagation();
    if (pop.hidden) open(); else close();
  });
  // 浮层里点任何一颗键都收起：这些动作都会改筛选或弹窗，留着反而挡视线。
  // 唯独「合集 / 标签」两颗是二级菜单的开关，点了要把浮层留着，让二级菜单就地展开。
  pop.addEventListener('click', event => {
    if (event.target.closest('.bd-quick-menu')) { close(); return; }
    if (event.target.closest('#bd-quick-btn,#tag-manage')) return;
    if (event.target.closest('.tb-btn,.text-button,button[role="menuitem"]')) close();
  });
  doc.addEventListener('click', event => {
    if (pop.hidden) return;
    if (event.target.closest?.('#tb-more')) return;
    close();
  });
  doc.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  return { close, open };
}
