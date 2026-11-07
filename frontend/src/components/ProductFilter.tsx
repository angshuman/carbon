'use client';

import { PRODUCTS, type ProductId } from '@/lib/products';

export type ProductFilterValue = 'all' | ProductId;

export function ProductFilter({
  value,
  onChange,
  counts,
}: {
  value: ProductFilterValue;
  onChange: (v: ProductFilterValue) => void;
  /** Optional per-product counts shown in chips */
  counts?: Partial<Record<ProductId | 'all', number>>;
}) {
  const chips: { id: ProductFilterValue; label: string }[] = [
    { id: 'all', label: 'All types' },
    ...PRODUCTS.map((p) => ({ id: p.id as ProductFilterValue, label: p.shortLabel })),
  ];

  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map((c) => {
        const active = value === c.id;
        const count = counts?.[c.id];
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onChange(c.id)}
            className={`text-xs px-2.5 py-1 rounded-full border font-medium transition ${
              active
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
            }`}
          >
            {c.label}
            {count != null ? (
              <span className={`ml-1 ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                {count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
