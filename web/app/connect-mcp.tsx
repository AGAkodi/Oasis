'use client';

import { useState } from 'react';

type Client = { id: string; label: string; where: string; code: string };

function clients(url: string): Client[] {
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      where: 'Run in your terminal',
      code: `claude mcp add --transport http oasis ${url}`,
    },
    {
      id: 'claude',
      label: 'Claude',
      where: 'claude.ai or the desktop app: Settings → Connectors → Add custom connector',
      code: `Name: Oasis\nURL:  ${url}`,
    },
    {
      id: 'cursor',
      label: 'Cursor',
      where: '.cursor/mcp.json in your project',
      code: JSON.stringify({ mcpServers: { oasis: { url } } }, null, 2),
    },
    {
      id: 'desktop',
      label: 'Claude Desktop (config file)',
      where: 'claude_desktop_config.json, through mcp-remote',
      code: JSON.stringify(
        { mcpServers: { oasis: { command: 'npx', args: ['-y', 'mcp-remote', url] } } },
        null,
        2,
      ),
    },
  ];
}

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="lp-copy"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

export function ConnectMcp({ url }: { url: string }) {
  const list = clients(url);
  const [active, setActive] = useState('claude-code');
  const current = list.find((c) => c.id === active) ?? (list[0] as Client);
  return (
    <div className="lp-connect-box">
      <div className="lp-url">
        <span className="lp-url-label">Server URL</span>
        <code>{url}</code>
        <CopyButton text={url} />
      </div>
      <div className="lp-tabs" role="tablist" aria-label="MCP client">
        {list.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={c.id === active}
            className={c.id === active ? 'lp-tab on' : 'lp-tab'}
            onClick={() => setActive(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <p className="lp-where">{current.where}</p>
      <div className="lp-code">
        <pre>{current.code}</pre>
        <CopyButton text={current.code} />
      </div>
      <p className="lp-where">
        Then ask <span className="lp-ask">Analyze wallet &lt;address&gt; with Oasis</span> or{' '}
        <span className="lp-ask">Check a $50 buy of &lt;token&gt; with Oasis</span>
      </p>
    </div>
  );
}
