import type { StatusTone } from "../_components/ui/status-badge";

// New enquiries need a reply, so they stand out; closed ones fade back.
const ENQUIRY_TONES: Record<string, StatusTone> = {
  new: "warning",
  in_review: "info",
  contacted: "success",
  closed: "neutral",
};

export function enquiryStatusTone(status: string): StatusTone {
  return ENQUIRY_TONES[status] ?? "neutral";
}
