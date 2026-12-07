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

/** Select all or, once every tool in the group is selected, Clear, at the right of the group's heading. */
function GroupAction({
  title,
  ids,
  selected,
  onChange,
}: {
  title: string;
  ids: string[];
  selected: string[];
  onChange: (tools: string[]) => void;
}) {
  if (ids.length === 0) return null;
  const allSelected = ids.every((id) => selected.includes(id));
  return (
    <Button
      size="sm"
      variant="ghost"
      className={styles.toolGroupAction}
      aria-label={allSelected ? `Clear ${title} tools` : `Select all ${title} tools`}
      onClick={() => onChange(allSelected ? selected.filter((id) => !ids.includes(id)) : unique([...selected, ...ids]))}
    >
      {allSelected ? 'Clear' : 'Select all'}
    </Button>
  );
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
    <div className={styles.toolGroup}>
      <Fieldset
        legend={
          <>
            {server.name} <span className={styles.optional}>MCP server</span>
          </>
        }
        hint={server.supports_wildcard ? 'This server allows any of its tools. Add the tool names to grant.' : undefined}
      >
        <GroupAction
          title={server.name}
          ids={unique(server.tools.map((tool) => tool.id))}
          selected={selected}
          onChange={onChange}
        />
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
    </div>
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
        <div key={group.id || group.title} className={styles.toolGroup}>
          <Fieldset legend={group.title}>
            <GroupAction
              title={group.title}
              ids={unique(group.tools.map((tool) => tool.id))}
              selected={selected}
              onChange={onChange}
            />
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
        </div>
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
