import React, { useState, useRef, useEffect } from 'react';
import type { UserEffect } from '../../types';
import { BpIcon } from '../../components/BpIcon';

interface QuickPromptsProps {
    t: (key: string, ...args: any[]) => any;
    setPrompt: (prompt: string) => void;
    disabled: boolean;
    userEffects: UserEffect[];
    onDeleteUserEffect: (id: string) => void;
}

export const QuickPrompts: React.FC<QuickPromptsProps> = ({ t, setPrompt, disabled, userEffects, onDeleteUserEffect }) => {
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const wrapperRef = useRef<HTMLDivElement>(null);

    const handleSelect = (value: string) => {
        if (value) {
            setPrompt(value);
        }
        setIsMenuOpen(false);
    };
    
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
                setIsMenuOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [wrapperRef]);
    
    const builtInPrompts = t('quickPrompts');

    return (
        <div className="relative" ref={wrapperRef}>
            <button
                onClick={() => setIsMenuOpen(prev => !prev)}
                disabled={disabled}
                aria-label={t('quickPromptsAriaLabel')}
                title={t('quickPromptsAriaLabel')}
                data-bp-ui-prompt-action=""
                className="flex-shrink-0 w-11 h-11 flex items-center justify-center text-white rounded-full disabled:opacity-50 disabled:cursor-not-allowed hover:brightness-110 transition-all duration-200"
                style={{ backgroundColor: 'var(--button-bg-color)' }}
            >
                <BpIcon name="ui.prompt-idea" size={24} />
            </button>
            {isMenuOpen && (
                <div data-bp-ui-surface="" className="absolute bottom-full left-0 mb-3 w-80 max-h-96 overflow-y-auto bg-[var(--ui-bg-color)] backdrop-blur-xl border border-white/10 rounded-xl shadow-2xl p-2 flex flex-col gap-1">
                    <h4 className="px-2 pt-1 pb-2 text-xs font-semibold text-gray-400 uppercase tracking-wider">{t('myEffects.title')}</h4>
                    {userEffects.length > 0 ? (
                        userEffects.map((effect) => (
                            <div key={effect.id} className="group flex items-center justify-between p-2 rounded-md hover:bg-white/10 text-white/90 text-sm transition-colors">
                                <button onClick={() => handleSelect(effect.value)} className="flex-grow text-left truncate">
                                    {effect.name}
                                </button>
                                <button
                                    onClick={() => onDeleteUserEffect(effect.id)}
                                    title={t('myEffects.deleteEffectTooltip')}
                                    className="ml-2 p-1 rounded-full opacity-0 group-hover:opacity-100 hover:bg-red-500/50 transition-opacity flex-shrink-0"
                                >
                                    <BpIcon name="ui.close" size={14} strokeWidth={2.5} />
                                </button>
                            </div>
                        ))
                    ) : (
                        <p className="px-2 pb-2 text-xs text-gray-500">{t('myEffects.noEffects')}</p>
                    )}
                    
                    <div className="border-t border-white/20 my-2 -mx-2"></div>
                    
                    {builtInPrompts.map((item: {name: string, value: string}, index: number) => (
                        <button 
                            key={index} 
                            onClick={() => handleSelect(item.value)}
                            className="block w-full text-left p-2 rounded-md hover:bg-white/10 text-white/90 text-sm transition-colors"
                        >
                            {item.name}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};