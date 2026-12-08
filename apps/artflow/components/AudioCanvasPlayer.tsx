import React, { useState, useRef, useEffect } from 'react';
import type { AudioElement } from '../types';
import { BpIcon } from './BpIcon';

interface AudioCanvasPlayerProps {
    element: AudioElement;
    isSelected?: boolean;
}

export const AudioCanvasPlayer: React.FC<AudioCanvasPlayerProps> = ({ element, isSelected }) => {
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const progressInputRef = useRef<HTMLInputElement | null>(null);
    const currentTimeLabelRef = useRef<HTMLSpanElement | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [duration, setDuration] = useState(element.duration || 0);
    const [playbackRate, setPlaybackRate] = useState(1);
    const [isLooping, setIsLooping] = useState(false);
    const [volume, setVolume] = useState(1);
    const [isMuted, setIsMuted] = useState(false);

    const formatTime = (secs: number) => {
        if (isNaN(secs) || secs < 0) return '0:00';
        const m = Math.floor(secs / 60);
        const s = Math.floor(secs % 60);
        return `${m}:${s < 10 ? '0' : ''}${s}`;
    };

    // 性能：timeupdate 每秒 ~4 次，若走 setState 会整卡重渲（几十个节点 diff），
    // 多张音频卡同时播放时成倍放大。进度条与时间文本改为 ref 直写 DOM，
    // React state 只保留低频信号（播放态/时长/音量等）。
    const paintProgress = (time: number, total: number) => {
        const input = progressInputRef.current;
        if (input) {
            input.value = String(time);
            const percent = total > 0 ? Math.min(100, (time / total) * 100) : 0;
            input.style.background = `linear-gradient(to right, var(--bp-card-accent-audio, var(--bp-accent)) 0%, var(--bp-card-accent-audio, var(--bp-accent)) ${percent}%, rgba(255,255,255,0.12) ${percent}%, rgba(255,255,255,0.12) 100%)`;
        }
        if (currentTimeLabelRef.current) {
            currentTimeLabelRef.current.textContent = formatTime(time);
        }
    };

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const updateTime = () => paintProgress(audio.currentTime, audio.duration || 0);
        const updateDuration = () => {
            if (audio.duration && !isNaN(audio.duration)) {
                setDuration(audio.duration);
            }
        };
        const handleEnded = () => {
            if (!isLooping) {
                setIsPlaying(false);
            }
        };

        audio.addEventListener('timeupdate', updateTime);
        audio.addEventListener('loadedmetadata', updateDuration);
        audio.addEventListener('ended', handleEnded);

        return () => {
            audio.removeEventListener('timeupdate', updateTime);
            audio.removeEventListener('loadedmetadata', updateDuration);
            audio.removeEventListener('ended', handleEnded);
        };
    }, [isLooping]);

    const togglePlay = (e?: React.MouseEvent) => {
        if (e) {
            e.stopPropagation();
        }
        const audio = audioRef.current;
        if (!audio) return;

        if (isPlaying) {
            audio.pause();
            setIsPlaying(false);
        } else {
            audio.play().then(() => setIsPlaying(true)).catch(console.error);
        }
    };

    const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
        e.stopPropagation();
        const newTime = parseFloat(e.target.value);
        if (audioRef.current) {
            audioRef.current.currentTime = newTime;
            paintProgress(newTime, duration);
        }
    };

    const cyclePlaybackRate = (e: React.MouseEvent) => {
        e.stopPropagation();
        const rates = [1, 1.25, 1.5, 2, 0.8];
        const nextIdx = (rates.indexOf(playbackRate) + 1) % rates.length;
        const nextRate = rates[nextIdx];
        setPlaybackRate(nextRate);
        if (audioRef.current) {
            audioRef.current.playbackRate = nextRate;
        }
    };

    const toggleLoop = (e: React.MouseEvent) => {
        e.stopPropagation();
        const next = !isLooping;
        setIsLooping(next);
        if (audioRef.current) {
            audioRef.current.loop = next;
        }
    };

    const toggleMute = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (audioRef.current) {
            audioRef.current.muted = !isMuted;
            setIsMuted(!isMuted);
        }
    };

    const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        e.stopPropagation();
        const val = parseFloat(e.target.value);
        setVolume(val);
        setIsMuted(val === 0);
        if (audioRef.current) {
            audioRef.current.volume = val;
            audioRef.current.muted = val === 0;
        }
    };

    const accent = 'var(--bp-card-accent-audio, var(--bp-accent))';
    const stopPropagation = (event: React.SyntheticEvent) => event.stopPropagation();
    const controlEvents = {
        onPointerDown: stopPropagation, onPointerMove: stopPropagation, onPointerUp: stopPropagation,
        onMouseDown: stopPropagation, onMouseMove: stopPropagation, onMouseUp: stopPropagation,
        onTouchStart: stopPropagation, onTouchMove: stopPropagation, onTouchEnd: stopPropagation,
        onClick: stopPropagation, onDoubleClick: stopPropagation, onWheel: stopPropagation,
        onKeyDown: stopPropagation, onKeyUp: stopPropagation,
    };

    return (
        <div data-audio-player data-selected={isSelected || undefined}
            className="bp-canvas-card bp-card-audio w-full h-full rounded-2xl border px-3 py-2.5 flex items-center gap-3 select-none cursor-grab active:cursor-grabbing group"
            style={{
                background: 'var(--bp-card-bg, #18181b)',
                color: 'var(--bp-text-primary, #fff)',
                borderColor: isSelected ? accent : 'var(--bp-border, #444)',
                boxShadow: '0 10px 30px rgba(0,0,0,0.38)',
            }}
            draggable={false}>
            <audio ref={audioRef} src={element.href} preload="none" />
            {/* 单一主控：播放键是这一张卡唯一的高饱和元素 */}
            <button type="button" onClick={togglePlay} aria-label={isPlaying ? '暂停' : '播放'}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full cursor-pointer transition-transform hover:scale-[1.03] active:scale-95"
                style={{ background: accent, color: 'var(--bp-card-bg, #18181b)' }}>
                {isPlaying ? <BpIcon name="ui.pause" size={15} />
                    : <BpIcon name="ui.play" size={15} />}
            </button>

            <div className="flex-1 min-w-0 flex flex-col gap-1.5 cursor-default" data-audio-controls {...controlEvents}>
                <div className="flex items-baseline justify-between gap-2 min-w-0">
                    <span className="truncate text-xs font-medium" title={element.name || 'Audio Track'}>{element.name || 'Audio Track'}</span>
                    <span className="shrink-0 text-[10px] tabular-nums" style={{ color: 'var(--bp-text-muted, rgba(255,255,255,0.55))' }}>
                        <span ref={currentTimeLabelRef}>0:00</span> / {formatTime(duration)}
                    </span>
                </div>

                <input ref={progressInputRef} aria-label="播放进度" type="range" min={0} max={duration || 100}
                    step={0.1} defaultValue={0} onChange={handleSeek}
                    className="w-full h-1 rounded-full cursor-pointer" style={{ accentColor: accent }} />

                {/* 次要控制：hover / 选中才出现，平时只留一条干净的进度 */}
                <div className={`flex items-center gap-1.5 transition-opacity duration-150 ${isSelected
                    ? 'opacity-100'
                    : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'}`}>
                    <button type="button" onClick={cyclePlaybackRate} aria-label="切换播放倍速"
                        className="h-5 rounded px-1 text-[10px] tabular-nums transition-colors hover:bg-white/10"
                        style={{ color: playbackRate === 1 ? 'var(--bp-text-muted, rgba(255,255,255,0.55))' : accent }}>
                        {playbackRate}x
                    </button>
                    <button type="button" onClick={toggleLoop} aria-label="循环播放" aria-pressed={isLooping}
                        className="grid h-5 w-5 place-items-center rounded transition-colors hover:bg-white/10"
                        style={{ color: isLooping ? accent : 'var(--bp-text-muted, rgba(255,255,255,0.55))' }}>
                        <BpIcon name="ui.loop" size={13} strokeWidth={1.7} />
                    </button>
                    <button type="button" onClick={toggleMute} aria-label={isMuted ? '取消静音' : '静音'} aria-pressed={isMuted}
                        className="grid h-5 w-5 place-items-center rounded transition-colors hover:bg-white/10"
                        style={{ color: 'var(--bp-text-muted, rgba(255,255,255,0.55))' }}>
                        <BpIcon name={isMuted || volume === 0 ? 'ui.volume-off' : 'ui.volume'} size={13} strokeWidth={1.7} />
                    </button>
                    <input aria-label="音量" type="range" min="0" max="1" step="0.05" value={isMuted ? 0 : volume}
                        onChange={handleVolumeChange} className="w-16 min-w-0 h-1 cursor-pointer" style={{ accentColor: accent }} />
                </div>
            </div>
        </div>
    );
};
