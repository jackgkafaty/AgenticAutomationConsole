import type { ToolChoice } from '../api/copilot';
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

/**
 * Every tool GitHub lists for the automation, once each, marked when it's already selected: the list Copilot picks
 * from when it improves the prompt. A tool GitHub lists in two groups keeps the first.
 */
export function toolChoices(catalog: ToolCatalog, selected: readonly string[]): ToolChoice[] {
  const enabled = new Set(selected);
  const choices = new Map<string, ToolChoice>();
  for (const group of catalog.tool_groups) {
    for (const tool of group.tools) {
      if (choices.has(tool.id)) continue;
      choices.set(tool.id, {
        id: tool.id,
        title: tool.title,
        group: group.title,
        description: tool.description,
        scope: tool.scope,
        enabled: enabled.has(tool.id),
      });
    }
  }
  for (const server of catalog.mcp_servers) {
    const prefix = `${server.name}/`;
    for (const tool of server.tools) {
      if (choices.has(tool.id)) continue;
      choices.set(tool.id, {
        id: tool.id,
        title: tool.id.startsWith(prefix) ? tool.id.slice(prefix.length) : tool.id,
        group: `${server.name} MCP server`,
        description: '',
        enabled: enabled.has(tool.id),
      });
    }
  }
  return [...choices.values()];
}
