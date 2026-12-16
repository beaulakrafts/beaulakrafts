export type PolicySection = { heading: string; text: string[]; list?: string[] };
export type Policy = {
  slug: string;
  title: string;
  summary: string;
  sections: PolicySection[];
};

export const POLICIES_UPDATED = "17 December 2026";

// Wording agreed with the shop owner. Keep it in line with what the site does.
export const POLICIES: Policy[] = [
  {
    slug: "shipping",
    title: "Shipping Policy",
    summary: "Where we deliver, how long it takes and how shipping is charged.",
    sections: [
      { heading: "Where we deliver", text: ["We deliver all over India."] },
      {
        heading: "How long it takes",
        text: [
          "Our products are handmade. Please allow 5–6 days for us to make and pack your order. Delivery time after that depends on your location and the courier.",
        ],
      },
      {
        heading: "Shipping charges",
        text: [
          "We add one flat delivery charge to each order, however many items you buy and wherever you are in India. You will see the delivery charge and the full total at checkout before you pay.",
        ],
      },
      {
        heading: "Your delivery details",
        text: [
          "Please check your address, PIN code and mobile number carefully. If something is wrong, contact us as soon as possible so we can correct it before the parcel leaves.",
        ],
      },
    ],
  },
  {
    slug: "returns",
    title: "Cancellation, Returns and Refunds",
    summary: "Please record an unboxing video. We need it for any damage or return request.",
    sections: [
      {
        heading: "Unboxing video",
        text: [
          "No complaints or returns will be accepted without a complete unboxing video.",
          "Please start recording before you open the package. The video must:",
        ],
        list: [
          "clearly show the sealed package first",
          "continue without any cuts until the package is fully opened",
          "show all the contents",
        ],
      },
      {
        heading: "Damaged or incorrect items",
        text: [
          "If something arrives damaged or incorrect, send us your unboxing video and your order details on WhatsApp or by email as soon as possible after delivery. We will review it and contact you about a replacement or refund.",
        ],
      },
      {
        heading: "Customised items",
        text: [
          "Customised and personalised items are made specially for you, so they cannot be returned.",
        ],
      },
      {
        heading: "Cancelling an order",
        text: [
          "You can cancel within 24 hours of placing your order. Message us on WhatsApp or email us with your order details.",
        ],
      },
      {
        heading: "Refunds",
        text: [
          "When a refund is approved for an online payment, we send it back to the payment method you used. Your bank or payment provider decides how soon it appears in your account.",
        ],
      },
    ],
  },
  {
    slug: "privacy",
    title: "Privacy Policy",
    summary: "What we collect, why we need it and who helps us process it.",
    sections: [
      {
        heading: "What we collect",
        text: [
          "When you order, we collect your name, mobile number, email address, delivery and billing address, and the items and choices in your order. If you contact us by WhatsApp, phone or email, we also receive what you send us.",
        ],
      },
      {
        heading: "How we use it",
        text: [
          "We use these details to prepare and deliver your order, take payment, answer your questions, handle refunds and keep the business records we need. We do not sell your personal information.",
        ],
      },
      {
        heading: "Payments",
        text: [
          "Online payments are processed by Razorpay. Your card, UPI and bank details are entered with Razorpay, and we do not receive or store your full card details.",
        ],
      },
      {
        heading: "Who we share it with",
        text: [
          "We share only what is needed with the services that help us run the shop: Razorpay for payments, the courier that delivers your order, the email service that sends your order updates, and our website and database hosting providers, whose servers may be outside India. We may also share information when the law requires it.",
        ],
      },
      {
        heading: "Information kept in your browser",
        text: [
          "Your browser stores your cart and the progress of your checkout so they are there when you return. You can remove them by clearing this site's data in your browser. We do not use advertising or analytics trackers.",
        ],
      },
      {
        heading: "Your choices",
        text: [
          "You can ask us to show, correct or delete the personal information we hold about you. We may need to keep some order and payment records where the law requires it.",
        ],
      },
    ],
  },
  {
    slug: "terms",
    title: "Terms and Conditions",
    summary: "The terms that apply when you use this website or order from us.",
    sections: [
      {
        heading: "About us",
        text: [
          "This website is run by BeaulaKrafts, a handmade candle and gifting brand. By using the website or placing an order, you agree to these terms.",
        ],
      },
      {
        heading: "Our products",
        text: [
          "Each piece is made by hand, so small differences in colour, shape and finish are normal. Some products are shown with illustrations until their photos are ready.",
        ],
      },
      {
        heading: "Orders and prices",
        text: [
          "Prices are in Indian rupees. A flat delivery charge is added at checkout. All orders depend on stock. If we cannot complete an order you have paid for, we will contact you and refund what you paid for it.",
        ],
      },
      {
        heading: "Cancellations, returns and refunds",
        text: [
          "Our Cancellation, Returns and Refunds page explains the 24-hour cancellation period and the unboxing video we need for any complaint or return.",
        ],
      },
      {
        heading: "Candle safety",
        text: [
          "Never leave a burning candle unattended. Keep candles away from children, pets, curtains and anything that can catch fire, and place them on a heat-safe surface.",
        ],
      },
      {
        heading: "Our content",
        text: [
          "The BeaulaKrafts name, designs, text and images belong to us. Please ask before using them.",
        ],
      },
      {
        heading: "The law that applies",
        text: [
          "These terms are governed by the laws of India. Nothing in them removes the rights you have under Indian consumer law.",
        ],
      },
    ],
  },
];
