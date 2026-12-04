import type { ToolCatalog } from '../api/types';

/** Tool IDs GitHub explicitly lists, plus any tool on an MCP server that allows its whole catalog. */
export function isToolAvailable(catalog: ToolCatalog, id: string): boolean {
  return (
    catalog.tool_groups.some((group) => group.tools.some((tool) => tool.id === id)) ||
    catalog.mcp_servers.some(
      (server) => server.tools.some((tool) => tool.id === id) || (server.supports_wildcard && id.startsWith(`${server.name}/`)),
    )
  );
}
