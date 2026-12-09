'use client';

import Link from 'next/link';
import { PRODUCTS } from '@/lib/products';

/** “New …” menu driven by the product registry — new products appear automatically. */
export function CreateProductMenu({
  primaryClassName = 'btn-primary text-sm',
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
          className={`px-3 py-2 rounded-md border-2 border-ink text-sm font-semibold shadow-neo-sm hover:translate-x-px hover:translate-y-px ${p.badgeClass}`}
          title={p.description}
        >
          + {p.createLabel}
        </Link>
      ))}
    </div>
  );
}
