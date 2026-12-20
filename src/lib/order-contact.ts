// Contact details. WhatsApp order lists are used only while online checkout is off.
export const ORDER_WHATSAPP_NUMBER = "919000460042";
export const ORDER_PHONE_DISPLAY = "+91 90004 60042";
export const ORDER_PHONE_HREF = "tel:+919000460042";
export const ORDER_EMAIL = "contact@beaulakrafts.com";

// A tap-to-call link for the number in Settings, written the same way everywhere.
export function phoneLink(saved: string) {
  if (!saved.trim()) return { href: ORDER_PHONE_HREF, display: ORDER_PHONE_DISPLAY };
  const digits = saved.replace(/\D/g, "").replace(/^(?:0|91)(?=\d{10}$)/, "");
  return digits.length === 10
    ? { href: `tel:+91${digits}`, display: `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` }
    : { href: `tel:${saved.replace(/[^\d+]/g, "")}`, display: saved };
}

export type WhatsAppOrderLine = {
  name: string;
  quantity: number;
  details?: string[];
};

export function whatsAppOrderUrl(lines: WhatsAppOrderLine[] = [], subtotal?: string): string {
  const message = lines.length
    ? [
        "Hello BeaulaKrafts, I would like to order:",
        ...lines.map((line) => {
          const details = line.details?.filter(Boolean) ?? [];
          return `- ${line.name} x ${line.quantity}${details.length ? ` (${details.join(", ")})` : ""}`;
        }),
        ...(subtotal ? [`Subtotal: ${subtotal}`] : []),
      ].join("\n")
    : "Hello BeaulaKrafts, I have a question.";
  return `https://wa.me/${ORDER_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}
