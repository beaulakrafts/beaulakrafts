"use client";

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

  return (
    <>
      <button
        aria-label={`Add ${minimumOrderQuantity > 1 ? `${minimumOrderQuantity} × ` : ""}${item.name} to cart`}
        className="card-button"
        disabled={state === "adding"}
        onClick={handleAdd}
        type="button"
      >
        {state === "adding"
          ? "Adding…"
          : minimumOrderQuantity > 1
            ? `Add ${minimumOrderQuantity} to cart`
            : "Add to cart"}
      </button>
      {error ? (
        <p className="card-message card-error" role="alert">{error}</p>
      ) : (
        <p className="card-message" role="status">
          {state === "added" ? "Added to your cart" : ""}
        </p>
      )}
    </>
  );
}
