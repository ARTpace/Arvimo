import type { Element, TextElement } from '../../types';
import type { ScopedPluginContext } from '../../plugin-runtime/scoped-context';
import { CANVAS_RUNTIME_SERVICE, type CanvasRuntimeHost } from '../../plugin-runtime/canvas-runtime';
import { listCommandContributions, invokeCommandContribution, isCommandEnabled, resolveCommandText } from '../../plugin-runtime/commands';
import { MCP_EXPORT_REGISTRY, type McpExportRegistry } from '../../plugin-runtime/mcp-exports';
import { SKIN_ENGINE_SERVICE, type SkinEngine } from '../../plugin-runtime/skin-engine';
import { runCanvasArrangement } from '../tools-canvas';
import { createCanvasMediaOperations } from './media-operations';

type Args = Record<string, unknown>;
const record = (value: unknown): value is Args => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
function ids(value: unknown, optional = false): string[] {
  if (value === undefined && optional) return [];
  if (!Array.isArray(value) || value.length > 1000 || value.some(id => typeof id !== 'string' || !id || id.length > 200) || new Set(value).size !== value.length) {
    throw new Error('Expected at most 1000 unique node IDs');
  }
  return value;
}
function editNodes(host: CanvasRuntimeHost, args: Args) {
  const snapshot = host.getSnapshot();
  const upsert = args.upsert ?? [], removeIds = ids(args.removeIds, true);
  if (!Array.isArray(upsert) || upsert.length + removeIds.length < 1 || upsert.length + removeIds.length > 100) throw new Error('Expected 1–100 node edits');
  const removed = new Set(removeIds), updated = new Set<string>();
  const nodes = new Map(snapshot.elements.map(element => [element.id, element]));
  for (const id of removed) if (!nodes.has(id)) throw new Error(`Node is not on the active board: ${id}`);
  for (const patch of upsert) {
    if (!record(patch) || typeof patch.id !== 'string' || !patch.id || patch.id.length > 200) throw new Error('Invalid node patch');
    if (updated.has(patch.id) || removed.has(patch.id)) throw new Error('Duplicate or conflicting node edits');
    if (Object.keys(patch).some(key => !['id', 'nodeType', 'x', 'y', 'width', 'height', 'rotation', 'properties'].includes(key))) throw new Error('Unsupported node field');
    let node = nodes.get(patch.id);
    const properties = patch.properties ?? {};
    if (!record(properties)) throw new Error('Invalid node properties');
    if (!node) {
      if (patch.nodeType !== 'text' || typeof properties.text !== 'string') throw new Error('New nodes require nodeType text and properties.text');
      node = { id: patch.id, type: 'text', x: 0, y: 0, width: 320, height: 120, text: '', fontSize: 24, fontColor: '#ffffff' } as TextElement;
    }
    if (node.isLocked) throw new Error('Unlock the node before editing');
    if (patch.nodeType !== undefined && (patch.nodeType !== 'text' || node.type !== 'text')) throw new Error('Cannot change node type');
    const geometry: Record<string, number> = {};
    for (const key of ['x', 'y', 'width', 'height', 'rotation']) {
      if (patch[key] === undefined) continue;
      if (!finite(patch[key], key === 'width' || key === 'height' ? Number.MIN_VALUE : -1e7, 1e7)) throw new Error(`Invalid ${key}`);
      if (!(key in node) && !['rotation'].includes(key)) throw new Error(`Node does not support ${key}`);
      geometry[key] = patch[key];
    }
    for (const [key, value] of Object.entries(properties)) {
      if (!['name', 'text', 'fontSize', 'fontColor'].includes(key)) throw new Error('Unsupported node property');
      if (key !== 'name' && node.type !== 'text') throw new Error('Text properties require a text node');
      if (key === 'fontSize' ? !finite(value, Number.MIN_VALUE, 1000) : typeof value !== 'string' || value.length > 20000) throw new Error(`Invalid ${key}`);
    }
    nodes.set(patch.id, { ...node, ...geometry, ...properties } as Element);
    updated.add(patch.id);
  }
  let previousSize = -1;
  while (previousSize !== removed.size) {
    previousSize = removed.size;
    for (const node of nodes.values()) if (node.parentId && removed.has(node.parentId)) removed.add(node.id);
  }
  for (const id of removed) {
    if (updated.has(id) || nodes.get(id)?.isLocked) throw new Error('Cannot edit a deleted child or delete a locked node');
  }
  host.commitElements(snapshot, [...nodes.values()].filter(node => !removed.has(node.id)));
  return { ok: true, boardId: snapshot.boardId, updated: [...updated], removed: [...removed], history: host.history('status') };
}

export function createCanvasRuntimeOperations(kernel: ScopedPluginContext) {
  const host = (): CanvasRuntimeHost => kernel.use(CANVAS_RUNTIME_SERVICE);
  // Resolve the App service lazily because plugin activation precedes the App effect.
  const mediaHost = {
    getSnapshot: () => host().getSnapshot(),
    assertWritable: (boardId: string) => host().assertWritable(boardId),
    commitElements: (snapshot: Parameters<CanvasRuntimeHost['commitElements']>[0], elements: readonly Element[]) => host().commitElements(snapshot, elements),
    appendGeneratedElements: (snapshot: Parameters<CanvasRuntimeHost['appendGeneratedElements']>[0], elements: readonly Element[]) => host().appendGeneratedElements(snapshot, elements),
  };
  const media = createCanvasMediaOperations(kernel, mediaHost);
  const commands = () => {
    const exported = kernel.has(MCP_EXPORT_REGISTRY) ? kernel.use<McpExportRegistry>(MCP_EXPORT_REGISTRY) : new Map();
    return listCommandContributions(kernel).filter(command => exported.get(command.pluginId)?.includes(command.id));
  };
  const skin = () => kernel.use<SkinEngine>(SKIN_ENGINE_SERVICE);
  return {
    dispose: () => media.dispose(),
    async handle(operation: string, args: Args, expiresAt?: number): Promise<unknown> {
      if (!record(args)) throw new Error('Arguments must be an object');
      const service = host();
      if (operation === 'get_canvas_context') {
        const snapshot = service.getSnapshot();
        return { sessionId: snapshot.sessionId, boardId: snapshot.boardId, revision: snapshot.revision,
          totalNodes: snapshot.elements.length, selectionIds: snapshot.selectionIds, view: service.getView(), background: snapshot.background,
          history: service.history('status'), theme: skin().currentId_(), themes: skin().listSkins().map(item => ({ id: item.id, name: item.name, mode: item.mode })) };
      }
      if (operation === 'list_canvas_commands') return { commands: commands().map(command => ({
        id: command.id, pluginId: command.pluginId, ...resolveCommandText(command.value, 'en'),
        enabled: isCommandEnabled(kernel, command), impact: command.value.mcp?.impact ?? 'write',
        destructive: command.value.mcp?.destructive ?? false, inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      })) };
      const readOnly = ['export_canvas_preview', 'get_canvas_generation', 'list_canvas_ai_providers'].includes(operation)
        || operation === 'canvas_history' && args.action === 'status';
      if (!readOnly && args.confirm !== true) throw new Error('Canvas writes require confirm:true');
      if (!['get_canvas_generation', 'cancel_canvas_generation', 'apply_canvas_generation', 'list_canvas_ai_providers'].includes(operation)) {
        if (typeof args.boardId !== 'string' || args.boardId !== service.getSnapshot().boardId) throw new Error('BOARD_MISMATCH: target must be the active board');
        if (!readOnly) service.assertWritable(args.boardId);
      }
      if (operation === 'edit_canvas_nodes') return editNodes(service, args);
      if (operation === 'select_canvas_nodes') {
        if (!['replace', 'add', 'remove'].includes(String(args.mode))) throw new Error('Invalid selection mode');
        return { selectionIds: service.select(ids(args.ids), args.mode as 'replace' | 'add' | 'remove') };
      }
      if (operation === 'focus_canvas_nodes') {
        const targets = ids(args.ids, true), existing = new Set(service.getSnapshot().elements.map(item => item.id));
        if (targets.some(id => !existing.has(id))) throw new Error('Unknown focus node');
        service.focus(targets);
        return { ok: true };
      }
      if (operation === 'arrange_canvas_nodes') {
        runCanvasArrangement(kernel, String(args.action), ids(args.ids));
        return { ok: true, revision: service.getSnapshot().revision, history: service.history('status') };
      }
      if (operation === 'canvas_history') {
        if (!['status', 'undo', 'redo'].includes(String(args.action))) throw new Error('Invalid history action');
        return service.history(args.action as 'status' | 'undo' | 'redo');
      }
      if (operation === 'update_canvas_view') {
        const { boardId: _board, confirm: _confirm, theme, ...patch } = args;
        if (Object.keys(patch).some(key => !['zoom', 'panOffset', 'grid', 'gridSnap', 'gridSize', 'desaturate', 'dimUnselected', 'background'].includes(key))) throw new Error('Unsupported view field');
        if (patch.zoom !== undefined && !finite(patch.zoom, 0.01, 64)) throw new Error('Zoom must be 0.01–64');
        if (patch.gridSize !== undefined && !finite(patch.gridSize, 8, 256)) throw new Error('Grid size must be 8–256');
        for (const key of ['grid', 'gridSnap', 'desaturate', 'dimUnselected']) if (patch[key] !== undefined && typeof patch[key] !== 'boolean') throw new Error(`Invalid ${key}`);
        if (patch.panOffset !== undefined && (!record(patch.panOffset) || !finite(patch.panOffset.x, -1e7, 1e7) || !finite(patch.panOffset.y, -1e7, 1e7))) throw new Error('Invalid pan offset');
        if (patch.background !== undefined && patch.background !== null && (typeof patch.background !== 'string' || !/^#[a-f\d]{6}([a-f\d]{2})?$/i.test(patch.background))) throw new Error('Background requires a hex color or null');
        if (theme !== undefined && (typeof theme !== 'string' || !skin().listSkins().some(item => item.id === theme))) throw new Error('Unknown theme ID; use get_canvas_context');
        if (typeof theme === 'string') skin().setSkin(theme);
        service.updateView(patch);
        return { ok: true };
      }
      if (operation === 'execute_canvas_command') {
        const command = commands().find(item => item.id === args.commandId);
        if (!command) throw new Error('Command is not exported by an enabled plugin');
        if (!await invokeCommandContribution(kernel, command)) throw new Error('Command is currently disabled; check selection requirements');
        return { ok: true, commandId: command.id };
      }
      return media.handle(operation, args, expiresAt);
    },
  };
}
