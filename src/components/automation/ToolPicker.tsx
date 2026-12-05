import { SyncIcon, XIcon } from '@primer/octicons-react';
import { useId } from 'react';
import type { McpServer, ToolCatalog } from '../../api/types';
import { isToolAvailable } from '../../lib/tools';
import { Button } from '../ui/Button';
import { Badge, Callout, Skeleton } from '../ui/Feedback';
import { Checkbox, ChipInput, Fieldset } from '../ui/Form';
import styles from './AutomationForm.module.scss';

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function McpServerTools({
  server,
  selected,
  onChange,
}: {
  server: McpServer;
  selected: string[];
  onChange: (tools: string[]) => void;
}) {
  const inputId = useId();
  const prefix = `${server.name}/`;
  const listed = new Set(server.tools.map((tool) => tool.id));
  const custom = selected.filter((id) => id.startsWith(prefix) && !listed.has(id));
  return (
    <Fieldset
      legend={
        <>
          {server.name} <span className={styles.optional}>MCP server</span>
        </>
      }
      hint={server.supports_wildcard ? 'This server allows any of its tools. Add the tool names to grant.' : undefined}
    >
      {server.tools.length > 0 ? (
        <div className={styles.toolGrid}>
          {server.tools.map((tool) => (
            <Checkbox
              key={tool.id}
              checked={selected.includes(tool.id)}
              label={tool.id.startsWith(prefix) ? tool.id.slice(prefix.length) : tool.id}
              onChange={(checked) =>
                onChange(checked ? unique([...selected, tool.id]) : selected.filter((entry) => entry !== tool.id))
              }
            />
          ))}
        </div>
      ) : null}
      {server.supports_wildcard ? (
        <>
          <label className="visually-hidden" htmlFor={inputId}>
            Tool names from {server.name}
          </label>
          <ChipInput
            id={inputId}
            values={custom.map((id) => id.slice(prefix.length))}
            placeholder="tool_name, then press Enter"
            onChange={(names) =>
              onChange([...selected.filter((id) => !custom.includes(id)), ...names.map((name) => `${prefix}${name}`)])
            }
          />
        </>
      ) : null}
    </Fieldset>
  );
}

export function ToolPicker({
  status,
  catalog,
  error,
  selected,
  onChange,
  onRetry,
}: {
  status: 'idle' | 'loading' | 'ready';
  catalog: ToolCatalog | null;
  error?: string;
  selected: string[];
  onChange: (tools: string[]) => void;
  onRetry: () => void;
}) {
  if (status !== 'ready') {
    return (
      <div className={styles.loadingRows} aria-busy="true" aria-label="Loading tools">
        <Skeleton width="30%" />
        <Skeleton width="90%" />
        <Skeleton width="75%" />
      </div>
    );
  }
  if (!catalog) {
    return (
      <Callout
        tone="danger"
        title="Couldn’t load tools"
        action={
          <Button size="sm" icon={<SyncIcon size={16} />} onClick={onRetry}>
            Try again
          </Button>
        }
      >
        {error} {selected.length > 0 ? `${selected.length} tools stay selected.` : ''}
      </Callout>
    );
  }

  const readOnly = catalog.tool_groups.flatMap((group) => group.tools.filter((tool) => tool.scope === 'read').map((tool) => tool.id));
  const listedCount =
    catalog.tool_groups.reduce((total, group) => total + group.tools.length, 0) +
    catalog.mcp_servers.reduce((total, server) => total + server.tools.length, 0);
  const unavailable = selected.filter((id) => !isToolAvailable(catalog, id));
  const toggle = (id: string, on: boolean) => onChange(on ? unique([...selected, id]) : selected.filter((entry) => entry !== id));

  return (
    <div className={styles.tools}>
      <div className={styles.toolsHeader}>
        <span>
          {selected.length} selected · {listedCount} available
        </span>
        {readOnly.length > 0 ? (
          <Button size="sm" variant="ghost" onClick={() => onChange(unique([...selected, ...readOnly]))}>
            Select all read-only
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={selected.length === 0} onClick={() => onChange([])}>
          Clear
        </Button>
      </div>

      {catalog.tool_groups.map((group) => (
        <Fieldset key={group.id || group.title} legend={group.title}>
          <div className={styles.toolGrid}>
            {group.tools.map((tool) => (
              <Checkbox
                key={tool.id}
                checked={selected.includes(tool.id)}
                onChange={(on) => toggle(tool.id, on)}
                description={tool.description}
                label={
                  <span className={styles.toolLabel}>
                    {tool.title}
                    {tool.scope === 'write' ? <Badge tone="warning">Can write</Badge> : null}
                    {tool.scope === 'read' ? <Badge>Read only</Badge> : null}
                  </span>
                }
              />
            ))}
          </div>
        </Fieldset>
      ))}

      {catalog.mcp_servers.map((server) => (
        <McpServerTools key={server.name} server={server} selected={selected} onChange={onChange} />
      ))}

      {catalog.tool_groups.length === 0 && catalog.mcp_servers.length === 0 ? (
        <p className={styles.muted}>GitHub doesn’t list any tools.</p>
      ) : null}

      {unavailable.length > 0 ? (
        <Callout tone="warning" title="No longer available">
          <ul className={styles.unknownTools}>
            {unavailable.map((id) => (
              <li key={id}>
                <code>{id}</code>
                <Button size="sm" variant="ghost" iconOnly aria-label={`Remove ${id}`} icon={<XIcon size={14} />} onClick={() => toggle(id, false)} />
              </li>
            ))}
          </ul>
        </Callout>
      ) : null}
    </div>
  );
}
