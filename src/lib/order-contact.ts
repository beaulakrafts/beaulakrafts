// Contact details. WhatsApp order lists are used only while online checkout is off.
export const ORDER_WHATSAPP_NUMBER = "919000460042";
export const ORDER_PHONE_DISPLAY = "+91 90004 60042";
export const ORDER_PHONE_HREF = "tel:+919000460042";
export const ORDER_EMAIL = "beaulakrafts@gmail.com";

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
