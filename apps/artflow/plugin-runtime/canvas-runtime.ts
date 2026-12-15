import type { Board, Element } from '../types';
import type { CanvasDocumentStateStore } from '../utils/canvas-document-state';
import { applyCanvasOperation, commitCanvasOperation } from '../utils/operationHistory';
import { getElementBounds } from '../utils/canvasUtils';

export const CANVAS_RUNTIME_SERVICE = 'canvas.runtime';
export interface CanvasRuntimeSnapshot {
  sessionId: string;
  boardId: string;
  revision: number;
  elements: readonly Element[];
  selectionIds: readonly string[];
  background: string | null;
}
export interface CanvasRuntimeHost {
  getSnapshot(): CanvasRuntimeSnapshot;
  assertWritable(boardId: string): void;
  commitElements(expected: Pick<CanvasRuntimeSnapshot, 'sessionId' | 'boardId' | 'revision'>, elements: readonly Element[]): void;
  appendGeneratedElements(expected: Pick<CanvasRuntimeSnapshot, 'sessionId' | 'boardId'>, elements: readonly Element[]): void;
  select(ids: readonly string[], mode: 'replace' | 'add' | 'remove'): readonly string[];
  focus(ids: readonly string[]): void;
  getView(): Record<string, unknown>;
  updateView(patch: Record<string, unknown>): void;
  history(action: 'status' | 'undo' | 'redo'): { canUndo: boolean; canRedo: boolean };
}
export function createCanvasRuntimeHost(store: CanvasDocumentStateStore, callbacks: {
  selection(): readonly string[];
  setSelection(ids: string[]): void;
  isBusy(): boolean;
  focus(ids: readonly string[]): void;
  getView(): Record<string, unknown>;
  updateView(patch: Record<string, unknown>): void;
}): CanvasRuntimeHost {
  const active = (): Board => {
    const state = store.getSnapshot();
    const board = state.boards.find(item => item.id === state.activeBoardId);
    if (!board) throw new Error('No active canvas board');
    return board;
  };
  const assertWritable = (boardId: string) => {
    if (active().id !== boardId) throw new Error('BOARD_MISMATCH: target must be the active board');
    if (callbacks.isBusy()) throw new Error('BUSY: finish the current canvas interaction');
  };
  const cleanSelection = () => {
    const ids = new Set(active().elements.map(item => item.id));
    callbacks.setSelection(callbacks.selection().filter(id => ids.has(id)));
  };
  return {
    getSnapshot() {
      const board = active();
      return { sessionId: store.getSnapshot().sessionId, boardId: board.id, revision: store.revision(board.id),
        elements: board.elements, selectionIds: [...callbacks.selection()], background: board.canvasBackgroundColor ?? null };
    },
    assertWritable,
    commitElements(expected, elements) {
      assertWritable(expected.boardId);
      if (expected.sessionId !== store.getSnapshot().sessionId || expected.revision !== store.revision(expected.boardId)) {
        throw new Error('CONFLICT: canvas changed during the operation; read the current board before retrying');
      }
      const board = active();
      const ids = new Set(elements.map(item => item.id));
      if (ids.size !== elements.length) throw new Error('Duplicate canvas node IDs');
      const existing = new Set(board.elements.map(item => item.id));
      for (const other of store.getSnapshot().boards) {
        if (other.id === board.id) continue;
        if (other.elements.some(item => ids.has(item.id) && !existing.has(item.id))) throw new Error('Node ID already belongs to another board');
      }
      const next = [...elements];
      const journal = commitCanvasOperation(board.operationHistory, board.operationHistoryIndex, board.elements, next);
      store.setBoards(boards => boards.map(item => item.id === board.id ? { ...item, elements: next, ...journal } : item));
      cleanSelection();
    },
    appendGeneratedElements(expected, elements) {
      const state = store.getSnapshot();
      const board = state.boards.find(item => item.id === expected.boardId);
      if (state.sessionId !== expected.sessionId || !board) throw new Error('Original document or board is no longer open');
      if (state.activeBoardId === board.id) assertWritable(board.id);
      const existingIds = new Set(state.boards.flatMap(item => item.elements.map(element => element.id)));
      if (new Set(elements.map(item => item.id)).size !== elements.length || elements.some(item => existingIds.has(item.id))) throw new Error('Generated node ID conflict');
      const bounds = board.elements.map(item => getElementBounds(item, board.elements));
      let x = bounds.reduce((right, item) => Math.max(right, item.x + item.width), 0) + 32;
      const y = bounds.reduce((top, item) => Math.min(top, item.y), 0);
      const additions = elements.map(element => {
        const placed = { ...element, x, y };
        x += ('width' in element ? element.width : 480) + 32;
        return placed;
      });
      const next = [...board.elements, ...additions];
      const journal = commitCanvasOperation(board.operationHistory, board.operationHistoryIndex, board.elements, next);
      store.setBoards(boards => boards.map(item => item.id === board.id ? { ...item, elements: next, ...journal } : item));
    },
    select(ids, mode) {
      const board = active();
      assertWritable(board.id);
      if (ids.some(id => !board.elements.some(item => item.id === id))) throw new Error('Selection contains unknown node IDs');
      const current = callbacks.selection();
      const next = mode === 'add' ? [...new Set([...current, ...ids])]
        : mode === 'remove' ? current.filter(id => !ids.includes(id)) : [...new Set(ids)];
      callbacks.setSelection(next);
      return next;
    },
    focus: callbacks.focus,
    getView: callbacks.getView,
    updateView: callbacks.updateView,
    history(action) {
      const board = active();
      if (action !== 'status') {
        assertWritable(board.id);
        const index = action === 'undo' ? board.operationHistoryIndex : board.operationHistoryIndex + 1;
        const operation = board.operationHistory[index];
        if (operation) {
          const elements = applyCanvasOperation(board.elements, operation, action);
          store.setBoards(boards => boards.map(item => item.id === board.id ? { ...item, elements,
            operationHistoryIndex: action === 'undo' ? index - 1 : index } : item));
          cleanSelection();
        }
      }
      const current = active();
      return { canUndo: current.operationHistoryIndex >= 0, canRedo: current.operationHistoryIndex + 1 < current.operationHistory.length };
    },
  };
}
