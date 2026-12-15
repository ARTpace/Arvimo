// MCP 客户端配置只含启动字段；令牌、账号和接口 Key 一律不进入这里。
export function mcpClientConfig({ command, serverPath }) {
  return {
    mcpServers: {
      arvimo: { command, args: [String(serverPath).replace(/\\/g, '/')] },
    },
  };
}

// 设置页“复制给 AI”：把本机启动配置和注册步骤一次性交给外部 AI 客户端。
export function buildAssetVaultMcpHandoff({ command, serverPath }) {
  const config = JSON.stringify(mcpClientConfig({ command, serverPath }), null, 2);
  return [
    '把下面这段交给 AI 客户端，让它注册名为 arvimo 的 MCP 服务（Arvimo 素材库与画布）：',
    '',
    '```json',
    config,
    '```',
    '',
    '1. 先启动 Arvimo 工作台，再连接 MCP。',
    '2. 让客户端把上面的 mcpServers.arvimo 注册进它的 MCP 配置，然后调用 get_capabilities 验证素材库状态与 canvas.available，再调用 list_canvas_boards 检查画布连接。',
    '3. 如果客户端不能自行注册，就把这段文本贴到它的对话里，请它按说明配置；也可以把 JSON 配置块贴到客户端设置里的 MCP 配置文件。',
    '4. 配置只含本机启动命令和脚本路径；本操作不会自动修改客户端配置，也不会注册或启动 MCP。',
    '5. 素材库支持搜索、下载、标签和合集；打开画布后可用 get_canvas_context 查询当前画板，操作选区、排版、预览导出、图片处理、视图主题、AI 生成、撤销重做和已声明的插件命令。生成前调用 list_canvas_ai_providers，使用稳定 requestId 查询和重试同一任务。',
  ].join('\n');
}
