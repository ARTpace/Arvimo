
import React, { useLayoutEffect, useRef, useState } from 'react';
import { listCommandContributions, isCommandEnabled, invokeCommandContribution, resolveCommandText } from '../plugin-runtime/commands';
import type { Element } from '../types';
import type { Kernel } from '../plugin-runtime/kernel';
import { listContextMenuContributions, type ContextMenuContext, type ContextMenuItem } from '../plugin-runtime/menu-contributions';
import { PluginErrorBoundary, reportPluginFailure } from '../plugin-runtime/plugin-error-boundary';
import { HOST_PLATFORM_SERVICE, type HostPlatformService } from '../plugin-runtime/host-platform';
import { MENU_BACK, MENU_CARET, MENU_ITEM, MENU_ITEM_DANGER, MENU_MIN_WIDTH, MENU_SEPARATOR, MENU_SHORTCUT, MENU_SURFACE, MENU_VIEWPORT_MARGIN } from './menu-ui';

/**
 * 右键菜单通用宿主：只负责弹出定位、按 ui_menus 贡献项渲染、分组分隔线与关闭时机。
 * 菜单项内容全部来自 `ui_menus` 贡献（builtin.canvas-menus 提供原内置项，第三方可追加）。
 *
 * 视觉规格与尺寸常量在 `menu-ui.ts` + index.css 的 `.bp-menu*`：以前用 px-3 py-2 拼，
 * 每加一项菜单就高一截，现在行高固定 28、宽 236。
 */
interface ContextMenuProps {
    kernel: Kernel;
    x: number;
    y: number;
    language: 'en' | 'zho';
    elementId: string | null;
    elements: Element[];
    selectedElementIds: string[];
    actions: ContextMenuContext['actions'];
    items?: ContextMenuItem[];
    onClose: () => void;
}

const GROUP_ORDER = ['history', 'clipboard', 'create', 'selection', 'workspace', 'canvas', 'arrange', 'image', 'image-tools', 'layer', 'group', 'view', 'presentation', 'window', 'export', 'file', 'destructive'];
// 顶层把「低频、成组」的项收进子菜单：默认一屏 15 行左右，不再一列到底要滚动。
const CATEGORIES: Record<string, [string, string]> = {workspace:['工作区','Workspace'],canvas:['画布','Canvas'],arrange:['排列与对齐','Arrange & align'],image:['图像','Images'], 'image-tools':['图像','Images'], layer:['图层顺序','Layer order'],view:['显示模式','View mode'],presentation:['放映','Presentation'],window:['窗口','Window'],export:['导出','Export'],file:['项目','Project']};
// 图像与图像工具同一个子菜单，避免顶层出现两个近义入口。
const GROUP_ALIAS: Record<string, string> = {'image-tools':'image'};

export const ContextMenu: React.FC<ContextMenuProps> = ({
    kernel,
    x,
    y,
    language,
    elementId,
    elements,
    selectedElementIds,
    actions,
    items = [],
    onClose,
}) => {
    const menuRef = useRef<HTMLDivElement>(null);
    const subRef = useRef<HTMLDivElement>(null);
    const [category, setCategory] = useState<string | null>(null);
    const [anchor, setAnchor] = useState({left: 0, top: 0});
    // 子菜单向右放不下时翻到左侧；两边都贴边就回落到父菜单左侧 5px。
    // 主菜单与子菜单共用这一套夹取，别各写一份。
    const placeMenu = (node: HTMLElement, left: number, top: number) => {
        const rect = node.getBoundingClientRect();
        const maxLeft = window.innerWidth - rect.width - MENU_VIEWPORT_MARGIN;
        const maxTop = window.innerHeight - rect.height - MENU_VIEWPORT_MARGIN;
        node.style.left = `${Math.max(MENU_VIEWPORT_MARGIN, Math.min(left, maxLeft))}px`;
        node.style.top = `${Math.max(MENU_VIEWPORT_MARGIN, Math.min(top, maxTop))}px`;
    };
    useLayoutEffect(() => {
        const node = menuRef.current;
        if (!node) return;
        const place = () => placeMenu(node, x, y);
        place();
        const outside = (event: PointerEvent) => { if (!node.contains(event.target as Node) && !subRef.current?.contains(event.target as Node)) onClose(); };
        const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } };
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', escape, true);
        window.addEventListener('resize', onClose);
        return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true); window.removeEventListener('resize', onClose); };
    }, [x, y, onClose]);
    useLayoutEffect(() => {
        const node = subRef.current;
        if (!node) return;
        const width = node.getBoundingClientRect().width || MENU_MIN_WIDTH;
        const parentLeft = menuRef.current?.getBoundingClientRect().left ?? MENU_VIEWPORT_MARGIN;
        const right = anchor.left + width + MENU_VIEWPORT_MARGIN;
        const left = right <= window.innerWidth ? anchor.left : Math.max(MENU_VIEWPORT_MARGIN, parentLeft - width - 5);
        placeMenu(node, left, anchor.top);
        // 打开子菜单后焦点落进第一项：键盘 ArrowRight 进来不再「看不见焦点在哪」。
        node.querySelector<HTMLButtonElement>('[role=menuitem]:not([disabled]):not(.bp-menu-back)')?.focus();
    }, [category, anchor]);
    const element = elementId ? elements.find(el => el.id === elementId) : null;
    const selectedElements = elements.filter(el => selectedElementIds.includes(el.id));
    const isMultiSelection = selectedElementIds.length > 1;

    const ctx: ContextMenuContext = { element, selectedElements, isMultiSelection, actions };

    // 宿主壳能不能控窗口：画布被素材库 iframe 嵌入时为 false（bridge 上没有 windowControl）。
    let windowControllable = false;
    try {
        const platform = kernel.has(HOST_PLATFORM_SERVICE)
            ? kernel.use(HOST_PLATFORM_SERVICE) as HostPlatformService | undefined : undefined;
        windowControllable = platform?.canWindowControls === true;
    } catch { windowControllable = false; }

    // 组序按 GROUP_ORDER，未知名组排最后（保持字母序），组内注册表已按 priority DESC。
    // ponytail: project existing commands; keep one implementation for menu/palette/shortcuts.
    const commandGroups: Record<string, string> = {View:'view', Arrange:'arrange', 'Window Tools':'window', Window:'window', Export:'export', Presentation:'presentation', Workspace:'canvas'};
    const projected = listCommandContributions(kernel).filter(entry => commandGroups[entry.value.group ?? ''] && entry.id !== 'workspace.fit-canvas').map(entry => ({
        entry: {id: `command:${entry.id}`, priority: entry.priority, pluginId: entry.pluginId},
        item: {group:commandGroups[entry.value.group!], label:() => resolveCommandText(entry.value, language).title,
            visible:() => true, enabled:() => isCommandEnabled(kernel, entry),
            run: () => invokeCommandContribution(kernel, entry),
            shortcut: entry.value.shortcut ? [entry.value.shortcut.mod && 'Ctrl', entry.value.shortcut.alt && 'Alt', entry.value.shortcut.shift && 'Shift', entry.value.shortcut.key.toUpperCase()].filter(Boolean).join('+') : undefined,
        } as ContextMenuItem,
    }));
    const visibleItems = [...listContextMenuContributions(kernel)
        .map(entry => ({ entry, item: entry.value as ContextMenuItem })),
        ...items.map((item, index) => ({entry:{id:`host:${index}`,priority:100-index,pluginId:undefined},item})), ...projected]
        .filter(({ item }) => {
            try { return item.visible(ctx); } catch { return false; }
        })
        .map(entry => ({ ...entry, item: GROUP_ALIAS[entry.item.group] ? { ...entry.item, group: GROUP_ALIAS[entry.item.group] } : entry.item }))
        // 窗口类项（最小化/最大化/关闭/置顶/不透明度/穿透）只有宿主壳能控制窗口时才有意义。
        // 画布被素材库以 iframe 嵌入时 canWindowControls 为 false，这里留一串永远灰着的项
        // 只会让人以为菜单坏了 —— 整组直接不出现。
        .filter(entry => windowControllable || entry.item.group !== 'window')
        .sort((a, b) => {
            const ga = GROUP_ORDER.indexOf(a.item.group);
            const gb = GROUP_ORDER.indexOf(b.item.group);
            const ra = ga === -1 ? GROUP_ORDER.length : ga;
            const rb = gb === -1 ? GROUP_ORDER.length : gb;
            if (ra !== rb) return ra - rb;
            return (b.entry.priority ?? 0) - (a.entry.priority ?? 0);
        });

    if (visibleItems.length === 0) return null;

    // 菜单项的 label() 是插件函数（render 期调用）、run() 也是（点击时调用）——错误边界抓不到事件回调，
    // 所以这两个调用各自 try/catch：抛错只影响这一条菜单项，不连累整张菜单，更不冒泡到根边界整页报错。
    const readItemLabel = (item: ContextMenuItem, pluginId: string | undefined, id: string): string => {
        try {
            return item.label(language);
        } catch (error) {
            reportPluginFailure('ui_menus', pluginId, 'label', error);
            return id;
        }
    };
    const runItem = (item: ContextMenuItem, pluginId: string | undefined): void => {
        try {
            Promise.resolve(item.run(ctx)).catch(error => reportPluginFailure('ui_menus', pluginId, 'run', error));
        } catch (error) {
            reportPluginFailure('ui_menus', pluginId, 'run', error);
        }
    };

    const enabled = (item: ContextMenuItem) => {        // 注意别把 selection 列进来：锁定所选/解锁所选自己就在这一组，列进来就永远解不开。
        if (['layer','group','destructive','arrange','image-tools','image'].includes(item.group) && selectedElements.some(element=>element.isLocked)) return false;
        try { return item.enabled?.(ctx) ?? true; } catch { return false; }
    };
    const navigateMenu = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not([disabled])')];
        if (!buttons.length) return;
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1 : (current+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
        event.preventDefault();buttons[next].focus();
    };
    const renderItem = ({entry,item}: typeof visibleItems[number]) => (
        <PluginErrorBoundary key={entry.id} slot="ui_menus" pluginId={entry.pluginId} label={entry.id}>
            <button type="button" role="menuitem" disabled={!enabled(item)}
                onClick={() => { runItem(item, entry.pluginId); onClose(); }}
                className={`${MENU_ITEM}${item.danger ? ' ' + MENU_ITEM_DANGER : ''}`}>
                <span>{readItemLabel(item, entry.pluginId, entry.id)}</span>
                {item.shortcut && <span className={MENU_SHORTCUT}>{item.shortcut}</span>}
            </button>
        </PluginErrorBoundary>
    );
    const surface = MENU_SURFACE;
    const groups = [...new Set(visibleItems.map(({item}) => item.group))];
    const openCategory = (button: HTMLElement, group: string) => {
        const rect = button.getBoundingClientRect();
        setAnchor({left:rect.right+5,top:rect.top});
        setCategory(group);
    };
    return <>
        <div ref={menuRef} data-bp-ui-surface="" role="menu" aria-label={language === 'zho' ? '画布菜单' : 'Canvas menu'} className={surface}
            style={{top:y,left:x}} onContextMenu={e=>e.preventDefault()} onClick={e=>e.stopPropagation()} onKeyDown={navigateMenu}>
            {groups.map((group,index) => <React.Fragment key={group}>
                {index > 0 && <div role="separator" className={MENU_SEPARATOR}/>}
                {CATEGORIES[group] ? <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={category===group}
                    className={MENU_ITEM}
                    onMouseEnter={event=>{if(window.innerWidth < 600) return; openCategory(event.currentTarget, group);}}
                    onClick={event=>openCategory(event.currentTarget, group)}
                    onKeyDown={event=>{if(event.key==='ArrowRight'){event.preventDefault();event.currentTarget.click();}}}>
                    {CATEGORIES[group][language==='zho'?0:1]}<span aria-hidden="true" className={MENU_CARET}>›</span>
                </button> : visibleItems.filter(({item})=>item.group===group).map(renderItem)}
            </React.Fragment>)}
        </div>
        {category && <div ref={subRef} data-bp-ui-surface="" role="menu" aria-label={CATEGORIES[category]?.[language==='zho'?0:1]} className={surface}
            style={{left:anchor.left,top:anchor.top}} onContextMenu={e=>e.preventDefault()} onClick={e=>e.stopPropagation()}
            onKeyDown={e=>{if(e.key==='ArrowLeft'){e.preventDefault();setCategory(null);} else navigateMenu(e);}}>
            <button type="button" role="menuitem" className={`${MENU_ITEM} ${MENU_BACK}`} onClick={()=>setCategory(null)}>← {CATEGORIES[category]?.[language==='zho'?0:1]}</button>
            {visibleItems.filter(({item})=>item.group===category).map(renderItem)}
        </div>}
    </>;
};
