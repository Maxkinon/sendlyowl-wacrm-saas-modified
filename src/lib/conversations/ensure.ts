import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The contact's conversation, opened if they have never messaged.
 * Business-initiated sends (templates from webhooks, orders,
 * automations) need one to record the message in the inbox.
 * One conversation per contact (unique index), so a race re-reads.
 */
export async function ensureConversation(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  contactId: string,
): Promise<string> {
  const find = async () => {
    const { data } = await db
      .from('conversations')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .maybeSingle();
    return (data?.id as string | undefined) ?? null;
  };
  const existing = await find();
  if (existing) return existing;
  const { data, error } = await db
    .from('conversations')
    .insert({ account_id: accountId, user_id: userId, contact_id: contactId, status: 'open' })
    .select('id')
    .single();
  if (data?.id) return data.id as string;
  const raced = await find();
  if (raced) return raced;
  throw new Error(`Could not open a conversation: ${error?.message ?? 'unknown error'}`);
}
