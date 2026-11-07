'use client';

import Link from 'next/link';
import { PRODUCTS } from '@/lib/products';

/** “New …” menu driven by the product registry — new products appear automatically. */
export function CreateProductMenu({
  primaryClassName = 'px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium',
}: {
  primaryClassName?: string;
}) {
  if (PRODUCTS.length === 1) {
    const p = PRODUCTS[0];
    return (
      <Link href={p.createHref} className={primaryClassName}>
        {p.createLabel}
      </Link>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {PRODUCTS.map((p) => (
        <Link
          key={p.id}
          href={p.createHref}
          className={`px-3 py-2 rounded-lg border text-sm font-medium hover:opacity-90 ${p.badgeClass}`}
          title={p.description}
        >
          + {p.createLabel}
        </Link>
      ))}
    </div>
  );
}
