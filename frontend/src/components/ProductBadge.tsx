'use client';

import { productById, productBadgeClass, type ProductId } from '@/lib/products';

export function ProductBadge({
  productId,
  className = '',
}: {
  productId: ProductId | string;
  className?: string;
}) {
  const p = productById(productId);
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-md border-2 border-ink px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${productBadgeClass(productId)} ${className}`}
    >
      {p?.shortLabel || productId}
    </span>
  );
}
