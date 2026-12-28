import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { notify } from '../stores/notificationStore.ts';
import { Button } from './ui.tsx';

// Comments, names of settings, addresses and ranges, variables: enough for the short snippets shown
const TOKENS = /(#.*$)|(\$\w+)|((?:\d{1,3}\.){3}\d{1,3}(?:\/\d+)?|[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,}(?:\/\d+)?)/gim;
const VALUE = 'text-cat-5';

function Line({ text }: Readonly<{ text: string }>) {
  const [, indent = '', word = '', rest = ''] = /^(\s*)([\w.]*)(.*)$/.exec(text) ?? [];
  const parts: { at: number; text: string; tone: string }[] = [];
  let end = 0;
  for (const match of rest.matchAll(TOKENS)) {
    if (match.index > end) parts.push({ at: end, text: rest.slice(end, match.index), tone: 'text-cat-4' });
    parts.push({ at: match.index, text: match[0], tone: match[1] ? 'text-muted italic' : VALUE });
    end = match.index + match[0].length;
  }
  parts.push({ at: end, text: rest.slice(end), tone: 'text-cat-4' });
  return (
    <>
      {indent}
      <span className="text-accent">{word}</span>
      {parts.map((p) => (
        <span key={p.at} className={p.tone}>
          {p.text}
        </span>
      ))}
      {'\n'}
    </>
  );
}

// A snippet to paste elsewhere: coloured with the theme's tokens, with its copy button
// wrap: a single long command, whole without scrolling sideways
export function CodeBlock({ code, label, wrap = false }: Readonly<{ code: string; label: string; wrap?: boolean }>) {
  const { t } = useTranslation();
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  // The clipboard API exists on HTTPS or localhost only: elsewhere, the selected text is copied
  async function copy() {
    try {
      if (window.isSecureContext && 'clipboard' in navigator) await navigator.clipboard.writeText(code);
      else {
        if (pre.current) window.getSelection()?.selectAllChildren(pre.current);
        if (!document.execCommand('copy')) throw new Error('copy');
        window.getSelection()?.removeAllRanges();
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify('error', t('instances.agent.copyFailed'));
    }
  }

  return (
    <div className="overflow-hidden rounded-md border border-border bg-bg0">
      <div className="flex items-center justify-between gap-3 border-b border-border bg-bg2 px-3 py-1.5">
        <span className="font-mono text-xs text-muted">{label}</span>
        <Button size="sm" variant={copied ? 'on' : 'primary'} onClick={copy}>
          {t(copied ? 'instances.agent.copiedShort' : 'instances.agent.copyShort')}
        </Button>
      </div>
      <pre
        ref={pre}
        className={`max-h-[36rem] overflow-auto px-3 py-2 font-mono text-xs leading-relaxed ${wrap ? 'whitespace-pre-wrap break-all' : ''}`}
      >
        {code.split('\n').map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines of a fixed text
          <Line key={i} text={line} />
        ))}
      </pre>
    </div>
  );
}
