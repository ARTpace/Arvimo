from pathlib import Path

ROOT = Path(r'H:/AI-Tools/Arvimo/apps/artflow')


def sub(rel, pairs):
    p = ROOT / rel
    s = p.read_text(encoding='utf-8')
    for old, new, expect in pairs:
        c = s.count(old)
        if c != expect:
            raise SystemExit(f'{rel}: expected {expect} matches, got {c}\nOLD={old[:140]!r}')
        s = s.replace(old, new)
    p.write_text(s, encoding='utf-8')
    print('OK', rel)


PFX = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"'


def svg(w, inner, aria=False, sw=None, cls=None, pfx=PFX):
    a = 'aria-hidden="true" ' if aria else ''
    c = f' className="{cls}"' if cls else ''
    return f'<svg {a}width="{w}" height="{w}" {pfx}{c}>{inner}</svg>'


# 1) 图标表补 11 个键
registry_add = (
    "  // —— 画布控件 / 音频 / 智能工具条（原内联 24 网格图标收敛至此）——\n"
    "  'ui.win-minimize':\n"
    "    '<path d=\"M5 17h14\"></path>',\n"
    "  'ui.win-restore':\n"
    "    '<path d=\"M8 8V5h11v11h-3M5 8h11v11H5z\"></path>',\n"
    "  'ui.win-maximize':\n"
    "    '<rect x=\"5\" y=\"5\" width=\"14\" height=\"14\" rx=\"1\"></rect>',\n"
    "  'ui.pause':\n"
    "    '<path d=\"M6 4h4v16H6zM14 4h4v16h-4z\" fill=\"currentColor\" stroke=\"none\"></path>',\n"
    "  'ui.play':\n"
    "    '<path d=\"m7 4 14 8-14 8z\" fill=\"currentColor\" stroke=\"none\"></path>',\n"
    "  'ui.loop':\n"
    "    '<path d=\"m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3\"></path>',\n"
    "  'ui.volume':\n"
    "    '<path d=\"m11 5-5 4H2v6h4l5 4z\"></path><path d=\"M16 8a6 6 0 0 1 0 8\"></path>',\n"
    "  'ui.volume-off':\n"
    "    '<path d=\"m11 5-5 4H2v6h4l5 4z\"></path><path d=\"m17 9 5 6m0-6-5 6\"></path>',\n"
    "  'ui.ai-rotate':\n"
    "    '<path d=\"M21 12a9 9 0 1 1-6.219-8.56\"></path><path d=\"M22 4h-4v4\"></path><path d=\"m12 6-1.9 4.8-4.8 1.9 4.8 1.9L12 18l1.9-4.8 4.8-1.9-4.8-1.9L12 6Z\"></path>',\n"
    "  'ui.remove-bg':\n"
    "    '<path d=\"M7 3H4a1 1 0 0 0-1 1v3\" stroke-dasharray=\"2 2\"></path><path d=\"M21 7V4a1 1 0 0 0-1-1h-3\" stroke-dasharray=\"2 2\"></path><path d=\"M17 21h3a1 1 0 0 0 1-1v-3\" stroke-dasharray=\"2 2\"></path><path d=\"M3 17v3a1 1 0 0 0 1 1h3\" stroke-dasharray=\"2 2\"></path><circle cx=\"12\" cy=\"10\" r=\"3\"></circle><path d=\"M12 13c-2.5 0-5 2-5 5v1h10v-1c0-3-2.5-5-5-5z\"></path>',\n"
    "  'ui.magic-sparkle':\n"
    "    '<path d=\"m12 3-1.9 4.8-4.8 1.9 4.8 1.9 1.9 4.8 1.9-4.8 4.8-1.9-4.8-1.9Z\"></path><path d=\"M5 3v4\"></path><path d=\"M19 17v4\"></path><path d=\"M3 5h4\"></path><path d=\"M17 19h4\"></path>',\n"
)
sub('plugin-runtime/icon-registry.ts', [(
    "  'ui.prompt-idea':\n"
    "    '<path d=\"M12 2.69l.13.04a7.9 7.9 0 0 1 5.92 6.61 8.27 8.27 0 0 1-1.77 6.13A8.52 8.52 0 0 1 12 21.31a8.52 8.52 0 0 1-4.28-5.83 8.27 8.27 0 0 1-1.77-6.13A7.9 7.9 0 0 1 11.87 2.73L12 2.69zM12 22v-1.16\"></path><path d=\"M9 19h6\"></path>',\n"
    "};",
    "  'ui.prompt-idea':\n"
    "    '<path d=\"M12 2.69l.13.04a7.9 7.9 0 0 1 5.92 6.61 8.27 8.27 0 0 1-1.77 6.13A8.52 8.52 0 0 1 12 21.31a8.52 8.52 0 0 1-4.28-5.83 8.27 8.27 0 0 1-1.77-6.13A7.9 7.9 0 0 1 11.87 2.73L12 2.69zM12 22v-1.16\"></path><path d=\"M9 19h6\"></path>',\n"
    + registry_add + "};", 1),
])

# 2) AudioCanvasPlayer：5 处 + import
P15 = PFX.replace('strokeWidth="2"', 'strokeWidth="1.5"')
P17 = PFX.replace('strokeWidth="2"', 'strokeWidth="1.7"')
music = (
    '                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">\n'
    '                    <path d="M9 18V5l12-2v13M9 8l12-2" /><ellipse cx="6" cy="18" rx="3" ry="3" /><ellipse cx="18" cy="16" rx="3" ry="3" />\n'
    '                </svg>'
)
sub('components/AudioCanvasPlayer.tsx', [
    ("import type { AudioElement } from '../types';",
     "import type { AudioElement } from '../types';\nimport { BpIcon } from './BpIcon';", 1),
    (music, '<BpIcon name="element.audio" size={24} strokeWidth={1.5} />', 1),
    (svg(12, '<path d="M6 4h4v16H6zM14 4h4v16h-4z" />', aria=True, pfx='viewBox="0 0 24 24" fill="currentColor"'),
     '<BpIcon name="ui.pause" size={12} />', 1),
    (svg(12, '<path d="m7 4 14 8-14 8z" />', aria=True, pfx='viewBox="0 0 24 24" fill="currentColor"'),
     '<BpIcon name="ui.play" size={12} />', 1),
    (svg(13, '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3" />', aria=True, pfx=P17),
     '<BpIcon name="ui.loop" size={13} strokeWidth={1.7} />', 1),
    ('<svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m11 5-5 4H2v6h4l5 4z" />{isMuted || volume === 0 ? <path d="m17 9 5 6m0-6-5 6" /> : <path d="M16 8a6 6 0 0 1 0 8" />}</svg>',
     '<BpIcon name={isMuted || volume === 0 ? \'ui.volume-off\' : \'ui.volume\'} size={13} strokeWidth={1.7} />', 1),
])

# 3) WindowChrome：4 处 + import
P18 = PFX.replace('strokeWidth="2"', 'strokeWidth="1.8"')
wc = lambda inner, linecap=False: (
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" '
    + ('strokeWidth="1.8" strokeLinecap="round"' if linecap else 'strokeWidth="1.8" strokeLinejoin="round"')
    + f'>{inner}</svg>'
)
sub('components/WindowChrome.tsx', [
    ("import { useLanguage } from '../utils/language-store';",
     "import { useLanguage } from '../utils/language-store';\nimport { BpIcon } from './BpIcon';", 1),
    (wc('<path d="M5 17h14" />', linecap=True), '<BpIcon name="ui.win-minimize" size={15} strokeWidth={1.8} />', 1),
    (wc('<path d="M8 8V5h11v11h-3M5 8h11v11H5z" />'), '<BpIcon name="ui.win-restore" size={15} strokeWidth={1.8} />', 1),
    (wc('<rect x="5" y="5" width="14" height="14" rx="1" />'), '<BpIcon name="ui.win-maximize" size={15} strokeWidth={1.8} />', 1),
    (wc('<path d="M6 6l12 12M18 6 6 18" />', linecap=True), '<BpIcon name="ui.close" size={15} strokeWidth={1.8} />', 1),
])

# 4) SmartToolbar：4 处 + import
P25 = PFX.replace('strokeWidth="2"', 'strokeWidth="2.5"')
sparkle = (
    '<path d="m12 3-1.9 4.8-4.8 1.9 4.8 1.9 1.9 4.8 1.9-4.8 4.8-1.9-4.8-1.9Z"/>'
    '<path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>'
)
sub('components/SmartToolbar.tsx', [
    ("import React from 'react';", "import React from 'react';\nimport { BpIcon } from './BpIcon';", 1),
    (svg(20, '<path d="M21 12a9 9 0 1 1-6.219-8.56"/><path d="M22 4h-4v4"/><path d="m12 6-1.9 4.8-4.8 1.9 4.8 1.9L12 18l1.9-4.8 4.8-1.9-4.8-1.9L12 6Z"/>'),
     '<BpIcon name="ui.ai-rotate" size={20} />', 1),
    (svg(20, '<path d="M7 3H4a1 1 0 0 0-1 1v3" strokeDasharray="2 2"></path><path d="M21 7V4a1 1 0 0 0-1-1h-3" strokeDasharray="2 2"></path><path d="M17 21h3a1 1 0 0 0 1-1v-3" strokeDasharray="2 2"></path><path d="M3 17v3a1 1 0 0 0 1 1h3" strokeDasharray="2 2"></path><circle cx="12" cy="10" r="3"></circle><path d="M12 13c-2.5 0-5 2-5 5v1h10v-1c0-3-2.5-5-5-5z"></path>'),
     '<BpIcon name="ui.remove-bg" size={20} />', 1),
    (svg(20, sparkle), '<BpIcon name="ui.magic-sparkle" size={20} />', 2),
])

# 5) PsdImportModal：4 处 + import
img_inner = (
    '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>\n'
    '                                    <circle cx="9" cy="9" r="2"/>\n'
    '                                    <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>\n'
    '                                '
)
layers_inner = (
    '<polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>\n'
    '                                    <polyline points="2 17 12 22 22 17"></polyline>\n'
    '                                    <polyline points="2 12 12 17 22 12"></polyline>\n'
    '                                '
)
sub('components/PsdImportModal.tsx', [
    ("import type { PsdParseResult } from '../plugin-runtime/format-handlers';",
     "import type { PsdParseResult } from '../plugin-runtime/format-handlers';\nimport { BpIcon } from './BpIcon';", 1),
    (svg(20, '<line x1="18" y1="6" x2="6" y2="18"></line>\n                            <line x1="6" y1="6" x2="18" y2="18"></line>\n                        '),
     '<BpIcon name="ui.close" size={20} />', 1),
    (svg(16, img_inner, cls='text-blue-400'), '<BpIcon name="element.image" size={16} className="text-blue-400" />', 1),
    (svg(16, layers_inner, cls='text-blue-400'), '<BpIcon name="topbar.layers" size={16} className="text-blue-400" />', 1),
    (svg(16, '<polyline points="9 18 15 12 9 6"></polyline>\n                        ', pfx=P25),
     '<BpIcon name="ui.chevron-right" size={16} strokeWidth={2.5} />', 1),
])

print('ALL DONE')
