/** 启动期从已校验 manifest 收集的 MCP 命令白名单。headless 只投影这份名单里的命令。 */
export const MCP_EXPORT_REGISTRY = 'mcp.exports';

export type McpExportRegistry = ReadonlyMap<string, readonly string[]>;

/** Loader owns changes; consumers receive the existing readonly map contract. */
export function registerMcpExports(kernel: import('./kernel').Kernel, pluginId: string, commands: readonly string[]) {
  if (!kernel.has(MCP_EXPORT_REGISTRY)) return () => {};
  const registry = kernel.use<Map<string, readonly string[]>>(MCP_EXPORT_REGISTRY);
  registry.set(pluginId, commands);
  return () => { if (registry.get(pluginId) === commands) registry.delete(pluginId); };
}
