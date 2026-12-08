/**
 * 右键菜单（以及将来其它下拉菜单）的视觉规格常量。
 *
 * 为什么单独成文件：菜单样式以前是散在 ContextMenu.tsx 里的 Tailwind 字符串，
 * 尺寸全靠 px-3 py-2 拼出来，越加项越高；而且用了 `hover:bg-white/10` 这类
 * 悬停工具类 —— 皮肤层（ui-theme-map.css:110）做的是「按类名盲匹配、
 * 不带 :hover 伪类」的映射，于是每个菜单项常驻 ──bp-ui-hover 底色，
 * 一列行看起来就是一堆独立小按钮。改用语义类，样式只认这里和 index.css。
 */
export const MENU_SURFACE = 'bp-menu';
export const MENU_ITEM = 'bp-menu-item';
export const MENU_ITEM_DANGER = 'bp-menu-item--danger';
export const MENU_SHORTCUT = 'bp-menu-shortcut';
export const MENU_CARET = 'bp-menu-caret';
export const MENU_SEPARATOR = 'bp-menu-sep';
export const MENU_BACK = 'bp-menu-back';

export const MENU_MIN_WIDTH = 236;
export const MENU_VIEWPORT_MARGIN = 8;
