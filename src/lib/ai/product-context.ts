// ============================================================
// product-context.ts
//
// Retrieves products relevant to a customer's question and formats
// them for injection into the AI system prompt. This is what lets
// the AI answer "how much is X?" or "do you have Y in stock?"
// without guessing.
//
// Strategy (mirrors knowledge.ts):
//   1. Fast COUNT — return [] when the account has no products
//      (most accounts: zero cost on the hot path)
//   2. Semantic path when an embeddings key is configured —
//      embed the question, RPC match_products_semantic
//   3. Lexical fallback / top-up — keyword search via
//      search_products_lexical (name/description/SKU/category ILIKE)
//
// All failures degrade to [] — never throws into the reply flow.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { embedTexts, toVectorLiteral } from './embeddings'

export interface ProductContextRow {
  name: string
  description: string | null
  price: number
  currency: string
  stock: number
}

const MAX_PRODUCTS = 5

/**
 * Retrieve up to MAX_PRODUCTS products relevant to the customer's
 * question, formatted as strings ready for the system prompt.
 *
 * Mirrors retrieveKnowledge's contract: config carries the account's
 * decrypted embeddings key (empty string when unset).
 */
export async function retrieveProductContext(
  db: SupabaseClient,
  accountId: string,
  config: { embeddingsApiKey: string | null },
  question: string,
): Promise<string[]> {
  try {
    // 1. Zero-product fast path
    const { count } = await db
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)

    if (!count) return []
    if (!question?.trim()) return []

    const seen = new Map<string, ProductContextRow>()
    const wanted = question.trim()

    // 2. Semantic path (needs the account's embeddings key)
    if (config.embeddingsApiKey) {
      try {
        const [embedding] = await embedTexts(config.embeddingsApiKey, [wanted])
        if (embedding?.length) {
          const { data } = await db.rpc('match_products_semantic', {
            p_account_id: accountId,
            p_query_embedding: toVectorLiteral(embedding),
            p_match_count: MAX_PRODUCTS,
          })
          for (const row of (data ?? []) as ProductContextRow[]) {
            if (seen.size >= MAX_PRODUCTS) break
            seen.set(row.name, row)
          }
        }
      } catch {
        // embeddings unavailable — lexical path below still works
      }
    }

    // 3. Lexical top-up / fallback
    if (seen.size < MAX_PRODUCTS) {
      // Extract candidate keywords from the question (words ≥ 3 chars)
      const keywords = Array.from(
        new Set(
          wanted
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .filter(w => w.length >= 3)
        ),
      ).slice(0, 4)

      for (const kw of keywords) {
        if (seen.size >= MAX_PRODUCTS) break
        const { data } = await db.rpc('search_products_lexical', {
          p_account_id: accountId,
          p_query: kw,
          p_match_count: MAX_PRODUCTS - seen.size,
        })
        for (const row of (data ?? []) as ProductContextRow[]) {
          if (seen.size >= MAX_PRODUCTS) break
          if (!seen.has(row.name)) seen.set(row.name, row)
        }
      }
    }

    if (seen.size === 0) return []

    // 4. Format for the prompt
    return Array.from(seen.values()).map(formatProduct)
  } catch (err) {
    // Product context is an enhancement — never break the reply
    console.warn('[ai product-context] retrieval failed:', err)
    return []
  }
}

function formatProduct(p: ProductContextRow): string {
  const price =
    p.currency === 'INR'
      ? `₹${Number(p.price).toLocaleString('en-IN')}`
      : `$${Number(p.price).toLocaleString('en-US')}`
  const availability = p.stock > 0 ? `in stock (${p.stock} available)` : 'out of stock'
  return `${p.name} — ${price}, ${availability}${p.description ? `. ${p.description}` : ''}`
}
