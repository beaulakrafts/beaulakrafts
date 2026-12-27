import { WHATSAPP_LINK, type AnnouncementMessage } from "./content-validation.ts";
import { formatPrice } from "./format-price.ts";

export type ShownMessage = { text: string; href: string | null; external: boolean };

// "{delivery}" always shows the charge from Settings, so the bar cannot disagree with checkout.
export function withDelivery(text: string, deliveryFee: string) {
  if (Number(deliveryFee) > 0) return text.replaceAll("{delivery}", formatPrice(deliveryFee));
  return text.replace(/(?:flat )?\{delivery\}(?: delivery)?/gi, "Free delivery");
}

export function shownAnnouncements(
  messages: AnnouncementMessage[],
  options: { deliveryFee: string; categorySlugs: string[]; whatsAppUrl: string },
): ShownMessage[] {
  return messages.flatMap(({ text, href }) => {
    // A category with nothing to buy is hidden, so its message waits too.
    const category = /^\/category\/([^/?#]+)/.exec(href)?.[1];
    if (category && !options.categorySlugs.includes(category)) return [];
    const link = href === WHATSAPP_LINK ? options.whatsAppUrl : href;
    return [{
      text: withDelivery(text, options.deliveryFee),
      href: link || null,
      external: link.startsWith("https://"),
    }];
  });
}
