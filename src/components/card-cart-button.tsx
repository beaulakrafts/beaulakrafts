"use client";

import Link from "next/link";
import { useState } from "react";
import { useCart } from "@/components/cart-provider";

type CardCartButtonProps = {
  productId: string;
  name: string;
  slug: string;
  price: string;
  imageUrl: string | null;
  minimumOrderQuantity: number;
};

// One-tap add from a product card. It adds the minimum order quantity; the cart
// provider checks stock, and the quantity can be changed in the cart.
export function CardCartButton({
  minimumOrderQuantity,
  ...item
}: CardCartButtonProps) {
  const { addItem } = useCart();
  const [state, setState] = useState<"idle" | "adding" | "added">("idle");
  const [error, setError] = useState("");

  async function handleAdd() {
    if (state === "adding") return;
    setState("adding");
    setError("");
    try {
      await addItem(item, minimumOrderQuantity);
      setState("added");
    } catch (reason) {
      setState("idle");
      setError(
        reason instanceof Error ? reason.message : "The product could not be added.",
      );
    }
  }

  const label = state === "adding"
    ? "Adding…"
    : minimumOrderQuantity > 1
      ? `Add ${minimumOrderQuantity} to cart`
      : "Add to cart";

  return (
    <>
      <button
        aria-label={`${label}: ${item.name}`}
        className="card-button"
        disabled={state === "adding"}
        onClick={handleAdd}
        type="button"
      >
        {label}
      </button>
      {error ? (
        <p className="card-message card-error" role="alert">{error}</p>
      ) : (
        <p className="card-message" role="status">
          {state === "added" ? <>Added. <Link className="go-to-cart" href="/cart">Go to cart</Link></> : null}
        </p>
      )}
    </>
  );
}
