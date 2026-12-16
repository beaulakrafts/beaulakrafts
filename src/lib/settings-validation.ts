export type StoreSettings = {
  store: {
    name: string;
    email: string;
    phone: string;
    address: string;
  };
  storefront: {
    timezone: string;
    deliveryFee: string;
    announcementVisible: boolean;
    announcementText: string;
    contactUrl: string;
    instagramUrl: string;
    facebookUrl: string;
  };
  closure: {
    closed: boolean;
    message: string;
  };
};

export const SETTINGS_SECTIONS = ["store", "storefront", "closure"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const STORE_CURRENCY = "INR";

export const DEFAULT_SETTINGS: StoreSettings = {
  store: { name: "BeaulaKrafts", email: "", phone: "", address: "" },
  storefront: {
    timezone: "Asia/Kolkata",
    deliveryFee: "79.00",
    announcementVisible: true,
    announcementText: "Handmade with care, for the moments that matter",
    contactUrl: "",
    instagramUrl: "",
    facebookUrl: "",
  },
  closure: {
    closed: false,
    message: "We're busy with orders at the moment and have paused new ones. Please check back soon.",
  },
};

export class SettingsValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "SettingsValidationError";
    this.status = status;
  }
}

function record(value: unknown) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SettingsValidationError("The settings are invalid.");
  }
  return value as Record<string, unknown>;
}

function text(
  source: Record<string, unknown>,
  key: string,
  label: string,
  max: number,
  required = false,
) {
  const raw = source[key];
  if (typeof raw !== "string") {
    throw new SettingsValidationError(`${label} is required.`);
  }
  const value = raw.trim();
  if (required && !value) {
    throw new SettingsValidationError(`${label} is required.`);
  }
  if (value.length > max) {
    throw new SettingsValidationError(
      `${label} must be ${max} characters or fewer.`,
    );
  }
  if (/[<>]/.test(value)) {
    throw new SettingsValidationError(`${label} cannot contain < or >.`);
  }
  return value;
}

function email(source: Record<string, unknown>, key: string, label: string) {
  const value = text(source, key, label, 254);
  if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new SettingsValidationError(`Enter a valid ${label.toLowerCase()}.`);
  }
  return value;
}

function url(source: Record<string, unknown>, key: string, label: string) {
  const value = text(source, key, label, 200);
  if (value) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(value);
    } catch {
      parsed = null;
    }
    if (!parsed || parsed.protocol !== "https:") {
      throw new SettingsValidationError(`${label} must be an https:// link.`);
    }
  }
  return value;
}

// Rupees as "79.00", or null when the value is not a usable amount. Zero means free delivery.
export function parseDeliveryFee(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{1,5}(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [rupees, paise = ""] = value.trim().split(".");
  return `${Number(rupees)}.${paise.padEnd(2, "0")}`;
}

export function isValidTimezone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value.includes("/") || value === "UTC";
  } catch {
    return false;
  }
}

export function parseSettingsSection(
  section: unknown,
  values: unknown,
): { section: SettingsSection; values: StoreSettings[SettingsSection] } {
  if (
    typeof section !== "string" ||
    !(SETTINGS_SECTIONS as readonly string[]).includes(section)
  ) {
    throw new SettingsValidationError("Choose a valid settings section.");
  }
  const source = record(values);

  if (section === "store") {
    const phone = text(source, "phone", "Contact number", 20);
    if (phone && !/^\+?[0-9 ()-]{7,20}$/.test(phone)) {
      throw new SettingsValidationError("Enter a valid contact number.");
    }
    return {
      section: "store",
      values: {
        name: text(source, "name", "Store name", 80, true),
        email: email(source, "email", "Business email"),
        phone,
        address: text(source, "address", "Business address", 300),
      },
    };
  }

  if (section === "closure") {
    if (typeof source.closed !== "boolean") {
      throw new SettingsValidationError("Choose whether the shop is open or closed.");
    }
    return {
      section: "closure",
      values: {
        closed: source.closed,
        message: text(source, "message", "Message", 300, true),
      },
    };
  }

  {
    const timezone = text(source, "timezone", "Store timezone", 60, true);
    if (!isValidTimezone(timezone)) {
      throw new SettingsValidationError("Choose a valid store timezone.");
    }
    if (typeof source.announcementVisible !== "boolean") {
      throw new SettingsValidationError("The announcement setting is invalid.");
    }
    const deliveryFee = parseDeliveryFee(source.deliveryFee);
    if (deliveryFee === null) {
      throw new SettingsValidationError("Enter the delivery charge in rupees, for example 79.");
    }
    const announcementText = text(source, "announcementText", "Announcement", 160);
    if (source.announcementVisible && !announcementText) {
      throw new SettingsValidationError(
        "Enter announcement text or hide the announcement bar.",
      );
    }
    return {
      section: "storefront",
      values: {
        timezone,
        deliveryFee,
        announcementVisible: source.announcementVisible,
        announcementText,
        contactUrl: url(source, "contactUrl", "Contact link"),
        instagramUrl: url(source, "instagramUrl", "Instagram link"),
        facebookUrl: url(source, "facebookUrl", "Facebook link"),
      },
    };
  }
}

export function mergeStoredSettings(
  rows: Partial<Record<SettingsSection, unknown>>,
): StoreSettings {
  const result: StoreSettings = structuredClone(DEFAULT_SETTINGS);
  for (const section of SETTINGS_SECTIONS) {
    const stored = rows[section];
    if (typeof stored !== "object" || stored === null) continue;
    try {
      const parsed = parseSettingsSection(section, {
        ...DEFAULT_SETTINGS[section],
        ...stored,
      });
      Object.assign(result, { [section]: parsed.values });
    } catch {
      // Invalid stored values fall back to defaults.
    }
  }
  return result;
}
