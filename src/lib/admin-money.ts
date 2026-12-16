export function formatAdminMoney(amount: string | null): string {
  if (amount === null) return "Pending";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(amount));
}
