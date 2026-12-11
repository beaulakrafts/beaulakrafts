export const ENQUIRY_STATUSES = [
  "new",
  "in_review",
  "contacted",
  "closed",
] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

export const ENQUIRY_STATUS_LABELS: Record<string, string> = {
  new: "New",
  in_review: "In review",
  contacted: "Contacted",
  closed: "Closed",
};

// The existing schema has no Quoted or Converted status, and closed is final.
const TRANSITIONS: Record<string, readonly EnquiryStatus[]> = {
  new: ["in_review", "contacted", "closed"],
  in_review: ["contacted", "closed"],
  contacted: ["closed"],
};

export class EnquiryValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "EnquiryValidationError";
    this.status = status;
  }
}

export function allowedEnquiryTransitions(status: string) {
  return TRANSITIONS[status] ?? [];
}

export function permissionForEnquiryStatus(next: EnquiryStatus) {
  return next === "closed" ? "enquiries.close" : "enquiries.respond";
}

export function parseEnquiryStatusUpdate(body: unknown) {
  if (typeof body !== "object" || body === null) {
    throw new EnquiryValidationError("Enter the status update details.");
  }
  const raw = body as Record<string, unknown>;
  if (
    typeof raw.status !== "string" ||
    !(ENQUIRY_STATUSES as readonly string[]).includes(raw.status)
  ) {
    throw new EnquiryValidationError("Choose a valid enquiry status.");
  }
  if (typeof raw.expectedStatus !== "string") {
    throw new EnquiryValidationError("The status update request is invalid.");
  }
  const status = raw.status as EnquiryStatus;
  if (!allowedEnquiryTransitions(raw.expectedStatus).includes(status)) {
    throw new EnquiryValidationError(
      `An enquiry that is "${ENQUIRY_STATUS_LABELS[raw.expectedStatus] ?? raw.expectedStatus}" cannot be changed to "${ENQUIRY_STATUS_LABELS[status]}".`,
      409,
    );
  }
  return { status, expectedStatus: raw.expectedStatus };
}

export type EnquiryFilters = {
  query: string;
  from: string | null;
  to: string | null;
  status: EnquiryStatus | null;
  page: number;
};

export const ENQUIRIES_PAGE_SIZE = 25;

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function validDate(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
    ? null
    : value;
}

export function parseEnquiryFilters(
  params: Record<string, string | string[] | undefined>,
): EnquiryFilters {
  const status = single(params.status);
  const page = Number.parseInt(single(params.page) ?? "1", 10);
  return {
    query: (single(params.q) ?? "").trim().slice(0, 100),
    from: validDate(single(params.from)),
    to: validDate(single(params.to)),
    status: (ENQUIRY_STATUSES as readonly string[]).includes(status ?? "")
      ? (status as EnquiryStatus)
      : null,
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
  };
}

export function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
