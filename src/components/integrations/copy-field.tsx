'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Monospace value with a copy button. */
export function CopyField({
  value,
  className,
  masked,
}: {
  value: string;
  className?: string;
  masked?: boolean;
}) {
  const t = useTranslations('Integrations');
  const [copied, setCopied] = useState(false);
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-lg border border-border bg-muted/40 py-1.5 pr-1.5 pl-3',
        className,
      )}
    >
      <code className="num min-w-0 flex-1 truncate text-xs text-foreground">
        {masked ? `${value.slice(0, 12)}••••••••` : value}
      </code>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard?.writeText(value).catch(() => undefined);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }}
        className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-background hover:text-foreground"
      >
        {copied ? <Check className="size-3.5 text-status-good" /> : <Copy className="size-3.5" />}
        {copied ? t('copied') : t('copy')}
      </button>
    </div>
  );
}

/** Small code block for examples. */
export function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="num max-h-64 overflow-auto rounded-lg border border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-foreground">
      {children}
    </pre>
  );
}
