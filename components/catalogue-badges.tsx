"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ProductBadges } from "@/components/product-badges";
import { useStorePath } from "@/components/store-link";
import { isProductBadgeEnabled, type ProductBadgeValues } from "@/lib/product-badges";

type BadgeMap = Record<string, ProductBadgeValues>;

const CatalogueBadgeContext = createContext<BadgeMap>({});

export function CatalogueBadgeProvider({
  skus,
  children,
}: {
  skus: string[];
  children: ReactNode;
}) {
  const storePath = useStorePath();
  const uniqueSkus = useMemo(
    () => Array.from(new Set(skus.map((sku) => sku.trim()).filter(Boolean))),
    [skus],
  );
  const [badges, setBadges] = useState<BadgeMap>({});

  useEffect(() => {
    if (!uniqueSkus.length) return;

    let cancelled = false;

    async function load() {
      try {
        const response = await fetch(storePath("/api/catalogue/badges"), {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ skus: uniqueSkus }),
        });

        if (response.redirected && new URL(response.url).pathname === "/login") {
          window.location.assign(response.url);
          return;
        }
        if (!response.ok) return;

        const body = await response.json() as { badges?: BadgeMap };
        if (!cancelled) setBadges(body.badges || {});
      } catch {
        // Product badges are optional decoration. Keep the catalogue usable
        // even when Magento cannot resolve these EAV fields.
      }
    }

    const timer = window.setTimeout(() => {
      void load();
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [uniqueSkus, storePath]);

  return <CatalogueBadgeContext.Provider value={badges}>
    {children}
  </CatalogueBadgeContext.Provider>;
}

export function CatalogueProductBadges({
  sku,
  initialValues,
  compact = true,
}: {
  sku: string;
  initialValues?: ProductBadgeValues;
  compact?: boolean;
}) {
  const deferred = useContext(CatalogueBadgeContext)[sku];

  return <ProductBadges
    values={deferred || initialValues}
    compact={compact}
  />;
}

export function CatalogueStockOverlay({
  sku,
  initialValues,
}: {
  sku: string;
  initialValues?: ProductBadgeValues;
}) {
  const deferred = useContext(CatalogueBadgeContext)[sku];
  if (!isProductBadgeEnabled(deferred || initialValues, "always_in_stock")) return null;

  return <span className="always-in-stock-overlay" role="img" aria-label="Always in stock"/>;
}
