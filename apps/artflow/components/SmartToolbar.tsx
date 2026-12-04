
import React from 'react';
import { BpIcon } from './BpIcon';

interface SmartToolbarProps {
    isVisible: boolean;
    top: number;
    left: number;
    selectionType: 'single-image' | 'multi-image' | 'none';
    onRemoveBackground: () => void;
    onGetPrompt: () => void;
    onAutoCombine: () => void;
    onAIRotate: () => void;
    t: (key: string) => string;
}

export const SmartToolbar: React.FC<SmartToolbarProps> = ({
    isVisible,
    top,
    left,
    selectionType,
    onRemoveBackground,
    onGetPrompt,
    onAutoCombine,
    onAIRotate,
    t
}) => {
    if (!isVisible) return null;

    const containerStyle: React.CSSProperties = {
        position: 'fixed',
        top: `${top}px`,
        left: `${left}px`,
        transform: 'translateY(-50%)',
        zIndex: 30,
        backgroundColor: 'var(--ui-bg-color)',
    };

    return (
        <div
            style={containerStyle}
            data-bp-ui-surface="" className="bg-[var(--ui-bg-color)] p-2 backdrop-blur-xl border border-white/10 rounded-full shadow-2xl flex flex-col items-center gap-2"
            onMouseDown={(e) => e.stopPropagation()}
        >
            {selectionType === 'single-image' && (
                <>
                    <button title={t('contextMenu.aiRotate')} onClick={onAIRotate} className="p-2 rounded-full hover:bg-white/20 text-white transition-colors">
                        <BpIcon name="ui.ai-rotate" size={20} />
                    </button>
                    <button title={t('contextMenu.removeBackground')} onClick={onRemoveBackground} className="p-2 rounded-full hover:bg-white/20 text-white transition-colors">
                        <BpIcon name="ui.remove-bg" size={20} />
                    </button>
                    <button title={t('contextMenu.getPrompt')} onClick={onGetPrompt} className="p-2 rounded-full hover:bg-white/20 text-white transition-colors">
                        <BpIcon name="ui.magic-sparkle" size={20} />
                    </button>
                </>
            )}
            {selectionType === 'multi-image' && (
                <>
                    <button title={t('contextMenu.autoCombine')} onClick={onAutoCombine} className="p-2 rounded-full hover:bg-white/20 text-white transition-colors">
                         <BpIcon name="ui.magic-sparkle" size={20} />
                    </button>
                </>
            )}
        </div>
    );
};
