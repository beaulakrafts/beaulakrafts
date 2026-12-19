"use client";

import Link from "next/link";
import { useState } from "react";
import { useCart } from "@/components/cart-provider";

type ProductCartControlsProps = {
  productId: string;
  name: string;
  slug: string;
  price: string;
  imageUrl: string | null;
  availableQuantity: number;
  colours: string[];
  minimumOrderQuantity: number;
};

export function ProductCartControls({
  productId,
  name,
  slug,
  price,
  imageUrl,
  availableQuantity,
  colours,
  minimumOrderQuantity,
}: ProductCartControlsProps) {
  const { addItem } = useCart();
  const [quantity, setQuantity] = useState(String(minimumOrderQuantity));
  const [addedQuantity, setAddedQuantity] = useState<number | null>(null);
  const [colour, setColour] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const minimum = minimumOrderQuantity;
  const maximum = Math.max(0, availableQuantity);
  const canAdd = maximum >= minimum;
  const parsedQuantity = Number(quantity);
  const normalizedQuantity = Number.isFinite(parsedQuantity)
    ? Math.min(maximum, Math.max(minimum, Math.floor(parsedQuantity)))
    : minimum;

  function changeQuantity(nextValue: number) {
    if (!Number.isFinite(nextValue)) return;
    setAddedQuantity(null);
    setError("");
    setQuantity(String(Math.min(maximum, Math.max(minimum, nextValue))));
  }

  async function handleAdd() {
    if (!canAdd || adding) return;
    if (colours.length > 0 && !colour) {
      setAddedQuantity(null);
      setError("Please choose a colour first.");
      return;
    }
    setAdding(true);
    setAddedQuantity(null);
    setError("");
    const submittedQuantity = normalizedQuantity;
    setQuantity(String(submittedQuantity));
    try {
      await addItem(
        {
          productId,
          name,
          slug,
          price,
          imageUrl,
        },
        submittedQuantity,
        colour || undefined,
      );
      setAddedQuantity(submittedQuantity);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "The product could not be added.",
      );
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="product-cart-controls">
      {colours.length > 0 && (
        <fieldset className="colour-choice">
          <legend>Colour{colour ? `: ${colour}` : ""}</legend>
          {colours.map((name) => (
            <label key={name}>
              <input
                checked={colour === name}
                name={`colour-${productId}`}
                onChange={() => {
                  setColour(name);
                  setAddedQuantity(null);
                  setError("");
                }}
                type="radio"
                value={name}
              />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="product-cart-quantity">
        <label htmlFor={`quantity-${productId}`}>Quantity</label>
        <div className="product-cart-stepper">
          <button
            aria-label="Decrease quantity"
            disabled={!canAdd || adding || normalizedQuantity <= minimum}
            onClick={() => changeQuantity(normalizedQuantity - 1)}
            type="button"
          >
            −
          </button>
          <input
            id={`quantity-${productId}`}
            disabled={!canAdd}
            max={maximum}
            min={minimum}
            onBlur={() => changeQuantity(normalizedQuantity)}
            onChange={(event) => {
              setQuantity(event.currentTarget.value);
              setAddedQuantity(null);
              setError("");
            }}
            step={1}
            type="number"
            value={quantity}
          />
          <button
            aria-label="Increase quantity"
            disabled={!canAdd || adding || normalizedQuantity >= maximum}
            onClick={() => changeQuantity(normalizedQuantity + 1)}
            type="button"
          >
            +
          </button>
        </div>
        {canAdd ? (
          <span className="product-cart-limit">
            {minimum > 1 ? `Minimum order ${minimum}. ` : ""}{maximum} in stock.
          </span>
        ) : (
          <span className="product-cart-limit">
            {minimum > 1 ? `Minimum order ${minimum}. ` : ""}Only {maximum} in stock.
          </span>
        )}
      </div>
      <button
        className="product-cart-button"
        disabled={!canAdd || adding}
        onClick={handleAdd}
        type="button"
      >
        {adding
          ? "Checking availability…"
          : addedQuantity !== null
            ? `Added ${addedQuantity} to cart`
            : "Add to cart"}
      </button>
      {error ? <p role="alert">{error}</p> : null}
      <p className="product-cart-added" role="status">
        {addedQuantity !== null ? <Link className="go-to-cart" href="/cart">Go to cart</Link> : null}
      </p>
    </div>
  );
}
