// ============================================================
// SessionWindowIndicator
//
// Displays the 24-hour WhatsApp messaging window status for a
// conversation. Shows:
//   • Green check — window open (can send free-form messages)
//   • Amber warning — window closing soon (< 2 hours left)
//   • Red lock — window closed (only templates allowed)
//
// Props:
//   • sessionExpiresAt — ISO timestamp from conversations table
//     (null = unknown, treated as open for backward compat)
// ============================================================

'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Lock, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface SessionWindowIndicatorProps {
  sessionExpiresAt: string | null;
  className?: string;
}

export function SessionWindowIndicator({
  sessionExpiresAt,
  className,
}: SessionWindowIndicatorProps) {
  const [status, setStatus] = useState<'open' | 'warning' | 'closed' | 'unknown'>('unknown');
  const [timeLeft, setTimeLeft] = useState<string>('');

  useEffect(() => {
    if (!sessionExpiresAt) {
      // Reset when the conversation has no window yet.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStatus('unknown');
      return;
    }

    const updateStatus = () => {
      const now = new Date();
      const expires = new Date(sessionExpiresAt);
      const diff = expires.getTime() - now.getTime();

      if (diff <= 0) {
        setStatus('closed');
        setTimeLeft('Expired');
      } else {
        const hours = Math.floor(diff / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));

        if (hours < 2) {
          setStatus('warning');
        } else {
          setStatus('open');
        }

        if (hours >= 1) {
          setTimeLeft(`${hours}h ${minutes}m`);
        } else {
          setTimeLeft(`${minutes}m`);
        }
      }
    };

    updateStatus();
    // Update every minute
    const interval = setInterval(updateStatus, 60 * 1000);
    return () => clearInterval(interval);
  }, [sessionExpiresAt]);

  // Don't render anything for unknown (null) sessions — permissive UX
  if (status === 'unknown') return null;

  const config = {
    open: {
      icon: CheckCircle2,
      color: 'text-green-600 dark:text-green-400',
      bg: 'bg-green-50 dark:bg-green-900/20',
      border: 'border-green-200 dark:border-green-800',
      label: 'Window open',
      description: `Free-form messages allowed for ${timeLeft}`,
    },
    warning: {
      icon: AlertCircle,
      color: 'text-amber-600 dark:text-amber-400',
      bg: 'bg-amber-50 dark:bg-amber-900/20',
      border: 'border-amber-200 dark:border-amber-800',
      label: 'Window closing soon',
      description: `Only ${timeLeft} left to send free-form messages`,
    },
    closed: {
      icon: Lock,
      color: 'text-red-600 dark:text-red-400',
      bg: 'bg-red-50 dark:bg-red-900/20',
      border: 'border-red-200 dark:border-red-800',
      label: 'Window closed',
      description: 'Only template messages can be sent now',
    },
  };

  const { icon: Icon, color, bg, border, label, description } = config[status];

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger>
          <div
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium',
              bg,
              border,
              color,
              className
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{label}</span>
            <Clock className="h-3 w-3 sm:hidden" />
          </div>
        </TooltipTrigger>
        <TooltipContent>
          <p className="font-semibold">{label}</p>
          <p className="text-muted-foreground">{description}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
