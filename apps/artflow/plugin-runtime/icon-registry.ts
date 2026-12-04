/**
 * icon-registry.ts —— 内置图标表 + 皮肤图标覆盖解析。
 * 值统一为 SVG inner markup（stroke="currentColor" 跟随文字色）；
 * 皮肤可用 data:image URI 覆盖任意键（BpIcon 检测前缀渲染 <img>）。
 * 皮肤未覆盖的键回落此表，此表缺键 = 图标缺失（消费端自行兜底）。
 */

export const BUILTIN_ICONS: Record<string, string> = {
  // —— TopBar ——
  'topbar.boards':
    '<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>',
  'topbar.search':
    '<circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" />',
  'topbar.open':
    '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
  'topbar.save':
    '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  'topbar.import':
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  'topbar.present':
    '<polygon points="5 3 19 12 5 21 5 3"></polygon>',
  'topbar.layers':
    '<polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline>',
  'topbar.frames':
    '<line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="9" y1="4" x2="9" y2="20"></line><line x1="15" y1="4" x2="15" y2="20"></line>',
  'topbar.tags':
    '<path d="M20.6 13.3 12.7 21a2 2 0 0 1-2.8 0L3 14.1V3h11.1l6.5 6.5a2.7 2.7 0 0 1 0 3.8Z" /><circle cx="8" cy="8" r="1.25" />',
  'topbar.extensions':
    '<rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" />',
  'topbar.settings':
    '<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06-.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>',
  // —— Toolbar 工具 ——
  'tool.select':
    '<path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/><path d="M13 13l6 6"/>',
  'tool.pan':
    '<polyline points="5 9 2 12 5 15"></polyline><polyline points="9 5 12 2 15 5"></polyline><polyline points="15 19 12 22 9 19"></polyline><polyline points="19 9 22 12 19 15"></polyline><line x1="2" y1="12" x2="22" y2="12"></line><line x1="12" y1="2" x2="12" y2="22"></line>',
  'tool.shapes':
    '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line>',
  'tool.rectangle':
    '<rect x="3" y="3" width="18" height="18" rx="2" ry="2" />',
  'tool.circle':
    '<circle cx="12" cy="12" r="10" />',
  'tool.triangle':
    '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>',
  'tool.line':
    '<line x1="5" y1="19" x2="19" y2="5"></line>',
  'tool.arrow':
    '<line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline>',
  'tool.pen':
    '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
  'tool.pen-group':
    '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  'tool.highlighter':
    '<path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/>',
  'tool.lasso':
    '<ellipse cx="12" cy="12" rx="8" ry="5" strokeDasharray="3 3" transform="rotate(-30 12 12)"/>',
  'tool.erase':
    '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21H7Z"/><path d="M22 21H7"/><path d="m5 12 5 5"/>',
  'tool.frame':
    '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>',
  'tool.text':
    '<polyline points="4 7 4 4 20 4 20 7"></polyline><line x1="9" y1="20" x2="15" y2="20"></line><line x1="12" y1="4" x2="12" y2="20"></line>',
  'tool.upload':
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  'tool.undo':
    '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  'tool.redo':
    '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13"/>',
  // —— Panel 通用（插件面板消费的规范图形，插件一律引用这里，不内联 SVG）——
  'ui.chevron-right':
    '<path d="M9 5.5 15.5 12 9 18.5"/>',
  'ui.check':
    '<path d="M5 12.5 10 17.5 19 6.5"/>',
  'ui.folder':
    '<path d="M3 7.5a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  // —— 图层面板素材类型（原 LayerPanel 内联 SVG 收敛至此，皮肤可覆盖）——
  'element.image':
    '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline>',
  'element.video':
    '<path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2" ry="2"/>',
  'element.audio':
    '<path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />',
  'element.markdown':
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>',
  'element.code':
    '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  'element.bookmark':
    '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  'element.font':
    '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  'element.model3d':
    '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  'element.file':
    '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/>',
  'element.group':
    '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>',
  'element.frame':
    '<rect x="3" y="3" width="18" height="18" rx="2" ry="2" stroke-dasharray="2 4"></rect>',
  'element.path':
    '<path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>',
  // —— 图层面板行内控件（原 LayerPanel 内联 SVG 收敛至此）——
  'ui.lock':
    '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path>',
  'ui.lock-open':
    '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path>',
  'ui.eye-off':
    '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>',
  'ui.eye':
    '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>',
  'ui.close':
    '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>',
  'ui.archive':
    '<path d="M6 9V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v4"/><path d="M3 13h18"/><path d="M18 17v4a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4"/>',
  'ui.trash':
    '<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>',
  // —— 元素 / 选区工具条（原 ElementToolbar、SelectionToolbar 内联 SVG 收敛至此）——
  'ui.copy':
    '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>',
  'ui.ungroup':
    '<rect x="3" y="14" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><path d="M17.5 14 14 17.5"/><path d="M6.5 7 10 3.5"/>',
  'ui.rasterize':
    '<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m3 16 7-7"/><path d="m21 3-7.873 7.873a4 4 0 0 0-1.127 2.828V22"/>',
  'ui.download':
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>',
  'ui.download-line':
    '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  'ui.crop':
    '<path d="M6.13 1L6 16a2 2 0 0 0 2 2h15"></path><path d="M1 6.13L16 6a2 2 0 0 1 2 2v15"></path>',
  'ui.border-radius':
    '<path d="M4 10V7a3 3 0 0 1 3-3h3m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>',
  'ui.dash-solid':
    '<line x1="5" y1="12" x2="19" y2="12"></line>',
  'ui.dash-long':
    '<line x1="4" y1="12" x2="8" y2="12"></line><line x1="12" y1="12" x2="16" y2="12"></line><line x1="20" y1="12" x2="22" y2="12"></line>',
  'ui.dash-short':
    '<line x1="4" y1="12" x2="5" y2="12"></line><line x1="9" y1="12" x2="11" y2="12"></line><line x1="15" y1="12" x2="18" y2="12"></line><line x1="22" y1="12" x2="22" y2="12"></line>',
  'ui.contrast':
    '<circle cx="12" cy="12" r="10"></circle><path d="M12 2a7 7 0 1 0 10 10"></path>',
  'ui.masonry':
    '<rect x="3" y="3" width="7" height="12" rx="1"/><rect x="14" y="3" width="7" height="8" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="18" width="7" height="3" rx="1"/>',
  'ui.align-left':
    '<line x1="4" y1="21" x2="4" y2="3"></line><rect x="8" y="6" width="8" height="4" rx="1"></rect><rect x="8" y="14" width="12" height="4" rx="1"></rect>',
  'ui.align-center':
    '<line x1="12" y1="21" x2="12" y2="3"></line><rect x="4" y="6" width="16" height="4" rx="1"></rect><rect x="6" y="14" width="12" height="4" rx="1"></rect>',
  'ui.align-right':
    '<line x1="20" y1="21" x2="20" y2="3"></line><rect x="8" y="6" width="8" height="4" rx="1"></rect><rect x="4" y="14" width="12" height="4" rx="1"></rect>',
  'ui.align-top':
    '<line x1="3" y1="4" x2="21" y2="4"></line><rect x="6" y="8" width="4" height="8" rx="1"></rect><rect x="14" y="8" width="4" height="12" rx="1"></rect>',
  'ui.align-middle':
    '<line x1="3" y1="12" x2="21" y2="12"></line><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="6" width="4" height="12" rx="1"></rect>',
  'ui.align-bottom':
    '<line x1="3" y1="20" x2="21" y2="20"></line><rect x="6" y="8" width="4" height="8" rx="1"></rect><rect x="14" y="4" width="4" height="12" rx="1"></rect>',
  // —— ui-plugin-manager 插件面板（原 16/20 viewBox 内联图标收敛至此，统一 24×24 绘制）——
  'ui.sliders':
    '<line x1="4" y1="6" x2="20" y2="6"></line><line x1="4" y1="12" x2="20" y2="12"></line><line x1="4" y1="18" x2="20" y2="18"></line><circle cx="8" cy="6" r="1.6" fill="currentColor" stroke="none"></circle><circle cx="15" cy="12" r="1.6" fill="currentColor" stroke="none"></circle><circle cx="10" cy="18" r="1.6" fill="currentColor" stroke="none"></circle>',
  'ui.chevron-down':
    '<path d="m6 9 6 6 6-6"></path>',
  'ui.package':
    '<path d="m12 2 9 5-9 5-9-5 9-5Z"></path><path d="M3 7v10l9 5 9-5V7"></path><path d="M12 12v10"></path>',
  'ui.book-open':
    '<path d="M12 7v14"></path><path d="M3 18a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1"></path>',
  'ui.refresh':
    '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path><path d="M3 3v5h5"></path>',
  'ui.info':
    '<circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path>',
  // —— ai-providers 提示词栏（原 24 网格内联图标收敛至此）——
  'ui.ratio-wide':
    '<rect x="2" y="7" width="20" height="10" rx="2" ry="2"></rect>',
  'ui.ratio-tall':
    '<rect x="7" y="2" width="10" height="20" rx="2" ry="2"></rect>',
  'ui.ratio-landscape':
    '<rect x="3" y="5" width="18" height="14" rx="2" ry="2"></rect>',
  'ui.ratio-portrait':
    '<rect x="5" y="3" width="14" height="18" rx="2" ry="2"></rect>',
  'ui.bookmark':
    '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"></path>',
  'ui.spinner':
    '<circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" fill="none" style="opacity:.25"></circle><path fill="currentColor" stroke="none" style="opacity:.75" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>',
  'ui.prompt-idea':
    '<path d="M12 2.69l.13.04a7.9 7.9 0 0 1 5.92 6.61 8.27 8.27 0 0 1-1.77 6.13A8.52 8.52 0 0 1 12 21.31a8.52 8.52 0 0 1-4.28-5.83 8.27 8.27 0 0 1-1.77-6.13A7.9 7.9 0 0 1 11.87 2.73L12 2.69zM12 22v-1.16"></path><path d="M9 19h6"></path>',
  // —— 画布控件 / 音频 / 智能工具条（原内联 24 网格图标收敛至此）——
  'ui.win-minimize':
    '<path d="M5 17h14"></path>',
  'ui.win-restore':
    '<path d="M8 8V5h11v11h-3M5 8h11v11H5z"></path>',
  'ui.win-maximize':
    '<rect x="5" y="5" width="14" height="14" rx="1"></rect>',
  'ui.pause':
    '<path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor" stroke="none"></path>',
  'ui.play':
    '<path d="m7 4 14 8-14 8z" fill="currentColor" stroke="none"></path>',
  'ui.loop':
    '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3"></path>',
  'ui.volume':
    '<path d="m11 5-5 4H2v6h4l5 4z"></path><path d="M16 8a6 6 0 0 1 0 8"></path>',
  'ui.volume-off':
    '<path d="m11 5-5 4H2v6h4l5 4z"></path><path d="m17 9 5 6m0-6-5 6"></path>',
  'ui.ai-rotate':
    '<path d="M21 12a9 9 0 1 1-6.219-8.56"></path><path d="M22 4h-4v4"></path><path d="m12 6-1.9 4.8-4.8 1.9 4.8 1.9L12 18l1.9-4.8 4.8-1.9-4.8-1.9L12 6Z"></path>',
  'ui.remove-bg':
    '<path d="M7 3H4a1 1 0 0 0-1 1v3" stroke-dasharray="2 2"></path><path d="M21 7V4a1 1 0 0 0-1-1h-3" stroke-dasharray="2 2"></path><path d="M17 21h3a1 1 0 0 0 1-1v-3" stroke-dasharray="2 2"></path><path d="M3 17v3a1 1 0 0 0 1 1h3" stroke-dasharray="2 2"></path><circle cx="12" cy="10" r="3"></circle><path d="M12 13c-2.5 0-5 2-5 5v1h10v-1c0-3-2.5-5-5-5z"></path>',
  'ui.magic-sparkle':
    '<path d="m12 3-1.9 4.8-4.8 1.9 4.8 1.9 1.9 4.8 1.9-4.8 4.8-1.9-4.8-1.9Z"></path><path d="M5 3v4"></path><path d="M19 17v4"></path><path d="M3 5h4"></path><path d="M17 19h4"></path>',
};

/** 皮肤覆盖值 → 渲染负载。data:/url( 视为图片资源，其余视为 SVG inner markup。 */
export function isImageIconValue(value: string): boolean {
  return value.startsWith('data:') || value.startsWith('url(');
}

// —— 运行时图标注册（插件扩展规范图标集的唯一入口）——
// 规则：BUILTIN_ICONS 是应用规范的权威表，插件注册**不得遮蔽**内置键；
// 解析优先级：皮肤覆盖 > 插件注册 > 内置表。注册返回 disposer，随插件卸载回收。

const registeredIcons = new Map<string, Record<string, string>>();
let registryVersion = 0;
const registryListeners = new Set<() => void>();

function notifyRegistryListeners(): void {
  registryVersion++;
  for (const l of [...registryListeners]) {
    try { l(); } catch (e) { console.error('[icon-registry] listener error:', e); }
  }
}

/**
 * 插件运行时注册图标（SVG inner markup 或 data:/url( 图片）。
 * 与内置键同名的条目被拒绝并告警（规范集本体不可被插件改写）。
 * 返回 disposer：插件卸载时调用以回收图标。
 */
export function registerIcons(ownerId: string, icons: Record<string, string>): () => void {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(icons ?? {})) {
    if (typeof value !== 'string' || value.trim().length === 0) continue;
    if (Object.prototype.hasOwnProperty.call(BUILTIN_ICONS, key)) {
      console.warn(`[icon-registry] ${ownerId}: builtin icon "${key}" cannot be shadowed, entry ignored`);
      continue;
    }
    clean[key] = value;
  }
  registeredIcons.set(ownerId, clean);
  notifyRegistryListeners();
  return () => {
    if (registeredIcons.get(ownerId) === clean) {
      registeredIcons.delete(ownerId);
      notifyRegistryListeners();
    }
  };
}

/** 全部已注册图标按注册顺序合并（后注册者覆盖同名键）。 */
export function getRegisteredIcons(): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const icons of registeredIcons.values()) Object.assign(merged, icons);
  return merged;
}

/** 订阅注册表变更（注册/注销均触发），返回退订函数。 */
export function subscribeIcons(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => { registryListeners.delete(listener); };
}

/** 解析图标：皮肤覆盖 > 插件注册 > 内置表；都没有返回 null（消费端自行兜底）。 */
export function resolveIcon(name: string, skinIcons: Record<string, string>): string | null {
  const override = skinIcons[name];
  if (typeof override === 'string' && override.trim().length > 0) return override;
  const registered = getRegisteredIcons()[name];
  if (typeof registered === 'string' && registered.length > 0) return registered;
  return BUILTIN_ICONS[name] ?? null;
}
