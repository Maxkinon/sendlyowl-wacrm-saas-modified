'use client';

import { PageEyebrow } from "@/components/layout/page-eyebrow";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Loader2,
  Package,
  PackageX,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface Product {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  price: number;
  currency: string;
  stock: number;
  category: string | null;
  image_url: string | null;
  is_active: boolean;
  times_sent: number;
  created_at: string;
}

const PAGE_SIZE = 24;

const EMPTY_FORM = {
  name: '',
  description: '',
  sku: '',
  price: '',
  currency: 'USD',
  stock: '',
  category: '',
  image_url: '',
};

export default function ProductsPage() {
  const t = useTranslations('Products');
  const { canEditSettings } = useAuth();
  const supabase = createClient();

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [categories, setCategories] = useState<string[]>([]);

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [deleting, setDeleting] = useState<Product | null>(null);

  // Race-condition guard (mirrors the contacts page pattern)
  const fetchSeq = useRef(0);

  const fetchProducts = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);

    let query = supabase
      .from('products')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

    if (search.trim()) {
      query = query.or(
        `name.ilike.%${search.trim()}%,description.ilike.%${search.trim()}%,sku.ilike.%${search.trim()}%`
      );
    }
    if (categoryFilter !== 'all') {
      query = query.eq('category', categoryFilter);
    }

    const { data, count } = await query;
    if (seq !== fetchSeq.current) return;

    setProducts((data as Product[]) ?? []);
    setTotalCount(count ?? 0);
    setLoading(false);
  }, [supabase, page, search, categoryFilter]);

  // Load unique categories for the filter dropdown
  useEffect(() => {
    supabase
      .from('products')
      .select('category')
      .not('category', 'is', null)
      .then(({ data }) => {
        const cats = Array.from(
          new Set((data as { category: string }[] | null)?.map(d => d.category) ?? [])
        ).filter(Boolean) as string[];
        setCategories(cats);
      });
  }, [supabase]);

  useEffect(() => {
    // Fetch-on-change, same pattern as the contacts page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchProducts();
  }, [fetchProducts]);

  function openCreate() {
    setEditing(null);
    setForm({ ...EMPTY_FORM });
    setDialogOpen(true);
  }

  function openEdit(p: Product) {
    setEditing(p);
    setForm({
      name: p.name,
      description: p.description ?? '',
      sku: p.sku ?? '',
      price: String(p.price ?? ''),
      currency: p.currency ?? 'USD',
      stock: String(p.stock ?? ''),
      category: p.category ?? '',
      image_url: p.image_url ?? '',
    });
    setDialogOpen(true);
  }

  async function handleSave() {
    if (!form.name.trim()) {
      toast.error(t('nameRequired'));
      return;
    }
    setSaving(true);

    const payload = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      sku: form.sku.trim() || null,
      price: parseFloat(form.price) || 0,
      currency: form.currency,
      stock: parseInt(form.stock, 10) || 0,
      category: form.category.trim() || null,
      image_url: form.image_url.trim() || null,
    };

    const res = editing
      ? await fetch(`/api/products/${editing.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      : await fetch('/api/products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

    const json = await res.json();

    if (!res.ok) {
      toast.error(json.error ?? t('saveFailed'), { duration: 6000 });
      setSaving(false);
      return;
    }

    toast.success(editing ? t('updated') : t('created'));
    setDialogOpen(false);
    setSaving(false);
    fetchProducts();
  }

  async function handleDelete() {
    if (!deleting) return;
    setSaving(true);

    const res = await fetch(`/api/products/${deleting.id}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success(t('deleted'));
      setDeleting(null);
      fetchProducts();
    } else {
      const json = await res.json();
      toast.error(json.error ?? t('deleteFailed'));
    }
    setSaving(false);
  }

  async function toggleActive(p: Product) {
    // Optimistic flip
    setProducts(prev =>
      prev.map(x => (x.id === p.id ? { ...x, is_active: !x.is_active } : x))
    );
    const res = await fetch(`/api/products/${p.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: !p.is_active }),
    });
    if (!res.ok) {
      // Roll back
      setProducts(prev =>
        prev.map(x => (x.id === p.id ? { ...x, is_active: p.is_active } : x))
      );
      toast.error(t('toggleFailed'));
    }
  }

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <PageEyebrow group="groupGrow" />
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {t('subtitle', { count: totalCount })}
          </p>
        </div>
        {canEditSettings && (
          <Button onClick={openCreate} className="gap-1.5">
            <Plus className="size-4" />
            {t('addProduct')}
          </Button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(0) }}
            placeholder={t('searchPlaceholder')}
            className="pl-8"
          />
        </div>
        {categories.length > 0 && (
          <Select
            value={categoryFilter}
            onValueChange={v => { if (v) { setCategoryFilter(v); setPage(0) } }}
          >
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('allCategories')}</SelectItem>
              {categories.map(c => (
                <SelectItem key={c} value={c}>{c}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Grid */}
      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </div>
      ) : products.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <PackageX className="size-10 text-muted-foreground/50" />
            <div>
              <p className="font-medium">{t('emptyTitle')}</p>
              <p className="text-sm text-muted-foreground mt-1">{t('emptyDesc')}</p>
            </div>
            {canEditSettings && (
              <Button onClick={openCreate} variant="outline" size="sm" className="mt-2 gap-1.5">
                <Plus className="size-3.5" />
                {t('addFirstProduct')}
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {products.map(p => (
            <Card
              key={p.id}
              className={`overflow-hidden transition-opacity ${!p.is_active ? 'opacity-60' : ''}`}
            >
              {/* Image */}
              <div className="aspect-[4/3] bg-muted relative flex items-center justify-center">
                {p.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.image_url}
                    alt={p.name}
                    className="object-cover w-full h-full"
                  />
                ) : (
                  <ImageIcon className="size-8 text-muted-foreground/40" />
                )}
                {!p.is_active && (
                  <Badge variant="secondary" className="absolute top-2 right-2">
                    {t('archived')}
                  </Badge>
                )}
                {p.stock === 0 && p.is_active && (
                  <Badge variant="destructive" className="absolute top-2 right-2">
                    {t('outOfStock')}
                  </Badge>
                )}
              </div>

              <CardContent className="p-3 space-y-2">
                <div>
                  <p className="font-medium text-sm leading-tight line-clamp-1">{p.name}</p>
                  {p.sku && (
                    <p className="text-xs text-muted-foreground font-mono mt-0.5">{p.sku}</p>
                  )}
                </div>
                {p.description && (
                  <p className="text-xs text-muted-foreground line-clamp-2">{p.description}</p>
                )}
                <div className="flex items-center justify-between pt-1">
                  <p className="text-sm font-semibold">
                    {p.currency === 'INR' ? '₹' : p.currency === 'USD' ? '$' : p.currency}{' '}
                    {Number(p.price).toLocaleString()}
                  </p>
                  <span className={`text-xs ${p.stock > 0 ? 'text-green-500' : 'text-muted-foreground'}`}>
                    {t('stock', { count: p.stock })}
                  </span>
                </div>
                <div className="flex items-center gap-1 pt-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0"
                    onClick={() => openEdit(p)}
                    disabled={!canEditSettings}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0"
                    onClick={() => toggleActive(p)}
                    disabled={!canEditSettings}
                  >
                    {p.is_active ? <PackageX className="size-3.5" /> : <Package className="size-3.5" />}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                    onClick={() => setDeleting(p)}
                    disabled={!canEditSettings}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            {t('pageOf', { current: page + 1, total: totalPages })}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm" variant="outline" disabled={page === 0}
              onClick={() => setPage(p => p - 1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              size="sm" variant="outline" disabled={page >= totalPages - 1}
              onClick={() => setPage(p => p + 1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Create / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? t('editProduct') : t('addProduct')}</DialogTitle>
            <DialogDescription>
              {editing ? t('editDesc') : t('addDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{t('name')}</Label>
              <Input
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder={t('namePlaceholder')}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t('description')}</Label>
              <Input
                value={form.description}
                onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                placeholder={t('descriptionPlaceholder')}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>{t('sku')}</Label>
                <Input
                  value={form.sku}
                  onChange={e => setForm(f => ({ ...f, sku: e.target.value }))}
                  placeholder="SKU-001"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t('category')}</Label>
                <Input
                  value={form.category}
                  onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                  placeholder={t('categoryPlaceholder')}
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label>{t('price')}</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.price}
                  onChange={e => setForm(f => ({ ...f, price: e.target.value }))}
                  placeholder="0.00"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t('currency')}</Label>
                <Select
                  value={form.currency}
                  onValueChange={v => v && setForm(f => ({ ...f, currency: v }))}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['USD', 'INR', 'EUR', 'GBP', 'BDT'].map(c => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t('stockLabel')}</Label>
                <Input
                  type="number"
                  min="0"
                  value={form.stock}
                  onChange={e => setForm(f => ({ ...f, stock: e.target.value }))}
                  placeholder="0"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>{t('imageUrl')}</Label>
              <Input
                value={form.image_url}
                onChange={e => setForm(f => ({ ...f, image_url: e.target.value }))}
                placeholder="https://…"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              {t('cancel')}
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin mr-1.5" />}
              {editing ? t('save') : t('create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <Dialog open={!!deleting} onOpenChange={open => !open && setDeleting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('deleteDesc', { name: deleting?.name ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin mr-1.5" />}
              {t('confirmDelete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
