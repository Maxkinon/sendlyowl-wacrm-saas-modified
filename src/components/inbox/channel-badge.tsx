'use client';

import { Images, MessageCircle, MessageSquare } from 'lucide-react';
import type { ChannelType } from '@/lib/channels/types';

interface ChannelBadgeProps {
  channelType: ChannelType | string | null | undefined;
  size?: 'sm' | 'md';
  className?: string;
}

const CHANNEL_CONFIG: Record<string, { icon: typeof MessageSquare; color: string; label: string }> = {
  whatsapp:  { icon: MessageSquare, color: 'text-green-500', label: 'WhatsApp' },
  instagram: { icon: Images,        color: 'text-pink-500',  label: 'Instagram' },
  messenger: { icon: MessageCircle, color: 'text-blue-500',  label: 'Messenger' },
};

/**
 * Small colored icon badge indicating which channel a conversation came from.
 * Renders nothing for WhatsApp (the default) or when channelType is unset.
 */
export function ChannelBadge({ channelType, size = 'sm', className = '' }: ChannelBadgeProps) {
  if (!channelType || channelType === 'whatsapp') return null;
  const cfg = CHANNEL_CONFIG[channelType];
  if (!cfg) return null;
  const Icon = cfg.icon;
  const iconSize = size === 'sm' ? 'size-3.5' : 'size-4';
  return (
    <span className={`inline-flex items-center ${cfg.color} ${className}`} title={cfg.label} aria-label={cfg.label}>
      <Icon className={iconSize} />
    </span>
  );
}
