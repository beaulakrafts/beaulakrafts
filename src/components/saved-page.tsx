"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ProductCard } from "@/components/product-card";
import { useSaved } from "@/components/use-saved";
import type { PublicProduct } from "@/lib/public-catalog";

type Loaded = { key: string; products: PublicProduct[] } | { key: string; error: true };

// The items saved in this browser. Products no longer in the shop are left out.
export function SavedPage() {
  const { ids } = useSaved();
  const [hydrated, setHydrated] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const key = ids.join(",");

  useEffect(() => {
    const timer = window.setTimeout(() => setHydrated(true), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    fetch(`/api/public/cart-products?ids=${encodeURIComponent(key)}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const products = (await response.json()) as PublicProduct[];
        if (!cancelled) setLoaded({ key, products });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  // A heart tapped on this page takes the item off straight away, without reloading.
  const current = loaded && "products" in loaded ? loaded.products : [];
  const products = ids.flatMap((id) => current.find((product) => product.id.toLowerCase() === id) ?? []);
  const waiting = !hydrated || (key !== "" && loaded?.key !== key && products.length < ids.length);
  const failed = loaded !== null && "error" in loaded && loaded.key === key;

  return (
    <main className="catalogue-page saved-page">
      <header className="catalogue-heading">
        <h1>Saved items</h1>
        <p className="catalogue-intro">
          Tap the heart on any product to save it here. Saved items stay on this device.
        </p>
      </header>
      {waiting ? (
        <p className="saved-status" role="status">Loading your saved items…</p>
      ) : failed ? (
        <p className="saved-status" role="alert">
          Your saved items could not be loaded. Please refresh the page to try again.
        </p>
      ) : products.length === 0 ? (
        <div className="catalogue-empty">
          <h2>Nothing saved yet</h2>
          <p>
            {ids.length > 0
              ? "The items you saved are no longer in the shop."
              : "Tap the heart on a product you like, and it will wait for you here."}
          </p>
          <Link className="button" href="/shop">Shop all</Link>
        </div>
      ) : (
        <div className="product-grid">
          {products.map((product, index) => (
            <ProductCard eager={index < 4} key={product.id} product={product} />
          ))}
        </div>
      )}
    </main>
  );
}
