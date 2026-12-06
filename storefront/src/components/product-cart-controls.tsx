"use client";

import { useState } from "react";
import { useCart } from "@/components/cart-provider";

type ProductCartControlsProps = {
  productId: string;
  name: string;
  slug: string;
  price: string;
  imageUrl: string | null;
  minimumOrderQuantity: number;
  availableQuantity: number;
};

export function ProductCartControls({
  productId,
  name,
  slug,
  price,
  imageUrl,
  minimumOrderQuantity,
  availableQuantity,
}: ProductCartControlsProps) {
  const { addItem } = useCart();
  const [quantity, setQuantity] = useState(minimumOrderQuantity);
  const [added, setAdded] = useState(false);
  const minimum = Math.max(1, minimumOrderQuantity);
  const maximum = Math.max(0, availableQuantity);
  const canAdd = maximum > 0 && minimum <= maximum;

  function changeQuantity(nextValue: number) {
    if (!Number.isFinite(nextValue)) return;
    setAdded(false);
    setQuantity(Math.min(maximum, Math.max(minimum, nextValue)));
  }

  function handleAdd() {
    if (!canAdd) return;
    addItem(
      {
        productId,
        name,
        slug,
        price,
        imageUrl,
      },
      quantity,
    );
    setAdded(true);
  }

  return (
    <div className="product-cart-controls">
      <div className="product-cart-quantity">
        <label htmlFor={`quantity-${productId}`}>Quantity</label>
        <div className="product-cart-stepper">
          <button
            aria-label="Decrease quantity"
            disabled={!canAdd || quantity <= minimum}
            onClick={() => changeQuantity(quantity - 1)}
            type="button"
          >
            −
          </button>
          <input
            id={`quantity-${productId}`}
            max={maximum}
            min={minimum}
            onChange={(event) =>
              changeQuantity(Number.parseInt(event.target.value, 10) || minimum)
            }
            step={1}
            type="number"
            value={quantity}
          />
          <button
            aria-label="Increase quantity"
            disabled={!canAdd || quantity >= maximum}
            onClick={() => changeQuantity(quantity + 1)}
            type="button"
          >
            +
          </button>
        </div>
        {canAdd ? (
          <span className="product-cart-limit">
            {minimum > 1 ? `Minimum ${minimum}` : ""}
            {minimum > 1 && maximum > minimum ? " · " : ""}
            {maximum > 0 ? `${maximum} available` : ""}
          </span>
        ) : (
          <span className="product-cart-limit">
            This product cannot be added at the moment.
          </span>
        )}
      </div>
      <button
        className="product-cart-button"
        disabled={!canAdd}
        onClick={handleAdd}
        type="button"
      >
        {added ? "Added to cart" : "Add to cart"}
      </button>
    </div>
  );
}
