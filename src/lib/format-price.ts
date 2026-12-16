// Whole rupees show without paise: ₹99, but ₹99.50.
export function formatPrice(price: string) {
  const value = Number(price);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}
