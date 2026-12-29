-- Allow multiple minus/color variants of the same product to share 1 barcode
-- while retaining unique product_code & independent stock_global per variant.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS barcode VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_products_barcode
  ON public.products (barcode);

-- 1. Backfill split variants (<base_code>-<COLOR>-<SIZE>) with their parent product_code
UPDATE public.products child
SET barcode = parent.product_code
FROM public.products parent
WHERE child.deleted_at IS NULL
  AND parent.deleted_at IS NULL
  AND child.store_id = parent.store_id
  AND child.id <> parent.id
  AND (child.barcode IS NULL OR btrim(child.barcode) = '')
  AND child.product_code LIKE parent.product_code || '-%'
  AND char_length(parent.product_code) >= 3;

-- 2. Backfill remaining products so barcode defaults to their product_code
UPDATE public.products
SET barcode = product_code
WHERE deleted_at IS NULL
  AND (barcode IS NULL OR btrim(barcode) = '')
  AND product_code IS NOT NULL
  AND btrim(product_code) <> '';
