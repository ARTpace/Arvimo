import {useEffect, useRef, useState} from 'react';

export interface ProgressiveMountOptions {
    /** 每帧放行多少条。40 条在千图档实测约 30ms/帧，安全落在长任务阈值内。 */
    chunk?: number;
    /** 手势/拖拽进行中关掉闸门：交互必须看到全量，不能边拖边补。 */
    enabled?: boolean;
    /**
     * 文档载入信号（每次 loadBoardData 递增）。
     * 只有它变化时才爬坡：缩放回总览同样会让可见集从 1 涨到 1000，
     * 但那是用户主动的视角切换，必须整屏立刻到位，不能渐进填充。
     */
    resetToken?: unknown;
}

/**
 * 把"一次性挂载大量节点"摊到多帧。
 *
 * 只对**文档载入**生效（见 resetToken）：一次性挂载 1000 个节点是 100ms 级长任务，
 * 用户看到的是"打开要等一秒"。摊到多帧后首帧先出视口内一批，其余在十几帧内补齐。
 */
export function useProgressiveMount<T>(items: readonly T[], {chunk = 40, enabled = true, resetToken}: ProgressiveMountOptions = {}): T[] {
    const [seenToken, setSeenToken] = useState(resetToken);
    const [limit, setLimit] = useState<number | null>(null);

    /**
     * 在**渲染期**而不是 effect 里响应载入信号。
     *
     * 文档替换时，外置 store 的新元素可能比版本号先到一帧；如果放在 effect 里开闸，
     * 那一帧已经整批挂上去了（实测仍有 138ms 长任务）。这里按 React 官方的
     * "props 变化时调整自身 state" 模式同步开闸，第一帧就只放 chunk 条。
     */
    if (seenToken !== resetToken) {
        setSeenToken(resetToken);
        setLimit(enabled && items.length >= chunk * 2 ? chunk : null);
    }

    useEffect(() => {
        if (limit === null) return;
        if (limit >= items.length) { setLimit(null); return; }
        const frame = requestAnimationFrame(() => {
            setLimit(current => (current === null ? null : Math.min(items.length, current + chunk)));
        });
        return () => cancelAnimationFrame(frame);
    }, [limit, items.length, chunk]);

    // 未在爬坡时原样返回同一个引用：下游 useMemo 靠引用相等跳过重算。
    return limit === null ? (items as T[]) : items.slice(0, limit);
}
