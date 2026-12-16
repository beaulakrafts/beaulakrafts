import "server-only";

import { revalidatePath } from "next/cache";
import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { db } from "@/lib/db";
import {
  ENQUIRIES_PAGE_SIZE,
  EnquiryValidationError,
  allowedEnquiryTransitions,
  escapeLike,
  parseEnquiryStatusUpdate,
  permissionForEnquiryStatus,
  type EnquiryFilters,
} from "@/lib/enquiry-validation";
import { isUuid } from "@/lib/inventory-validation";

export type EnquiryListItem = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  status: string;
  itemCount: number;
  totalQuantity: number;
  submittedAt: string;
};

export type EnquiryDetail = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  message: string | null;
  status: string;
  allowedStatuses: string[];
  submittedAt: string;
  updatedAt: string;
  closedAt: string | null;
  items: {
    id: string;
    productName: string;
    quantity: number | null;
    message: string | null;
  }[];
};

export async function getEnquiryList(filters: EnquiryFilters) {
  await requireAdmin();
  await requirePermission("enquiries.view");

  const where: string[] = [];
  const values: unknown[] = [];
  const add = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };
  if (filters.query) {
    const like = add(`%${escapeLike(filters.query)}%`);
    where.push(
      `(e.contact_name ILIKE ${like} OR e.email ILIKE ${like}
        OR e.phone_e164 ILIKE ${like} OR e.company_name ILIKE ${like})`,
    );
  }
  if (filters.status) where.push(`e.status = ${add(filters.status)}`);
  if (filters.from) {
    where.push(
      `e.created_at >= (${add(filters.from)}::date)::timestamp AT TIME ZONE 'Asia/Kolkata'`,
    );
  }
  if (filters.to) {
    where.push(
      `e.created_at < ((${add(filters.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`,
    );
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const total = await db.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM bulk_enquiries AS e ${whereSql}`,
    values,
  );
  const limit = add(ENQUIRIES_PAGE_SIZE);
  const offset = add((filters.page - 1) * ENQUIRIES_PAGE_SIZE);
  const result = await db.query<{
    id: string;
    contact_name: string;
    email: string;
    phone_e164: string | null;
    company_name: string | null;
    status: string;
    created_at: Date;
    item_count: string;
    total_quantity: string;
  }>(
    `SELECT e.id, e.contact_name, e.email, e.phone_e164, e.company_name,
            e.status, e.created_at,
            (SELECT COUNT(*) FROM bulk_enquiry_items AS i
              WHERE i.bulk_enquiry_id = e.id)::text AS item_count,
            (SELECT COALESCE(SUM(i.requested_quantity), 0)
               FROM bulk_enquiry_items AS i
              WHERE i.bulk_enquiry_id = e.id)::text AS total_quantity
     FROM bulk_enquiries AS e ${whereSql}
     ORDER BY e.created_at DESC, e.id
     LIMIT ${limit} OFFSET ${offset}`,
    values,
  );

  return {
    total: Number(total.rows[0].n),
    enquiries: result.rows.map(
      (row): EnquiryListItem => ({
        id: row.id,
        name: row.contact_name,
        email: row.email,
        phone: row.phone_e164,
        company: row.company_name,
        status: row.status,
        itemCount: Number(row.item_count),
        totalQuantity: Number(row.total_quantity),
        submittedAt: row.created_at.toISOString(),
      }),
    ),
  };
}

export async function getEnquiryDetail(
  id: string,
): Promise<EnquiryDetail | null> {
  await requireAdmin();
  await requirePermission("enquiries.view");
  if (!isUuid(id)) return null;

  const enquiry = await db.query<{
    id: string;
    contact_name: string;
    email: string;
    phone_e164: string | null;
    company_name: string | null;
    message: string | null;
    status: string;
    created_at: Date;
    updated_at: Date;
    closed_at: Date | null;
  }>(
    `SELECT id, contact_name, email, phone_e164, company_name, message, status,
            created_at, updated_at, closed_at
     FROM bulk_enquiries WHERE id = $1`,
    [id],
  );
  if (enquiry.rowCount !== 1) return null;
  const row = enquiry.rows[0];

  const items = await db.query<{
    id: string;
    product_name_snapshot: string;
    requested_quantity: number | null;
    message: string | null;
  }>(
    `SELECT id, product_name_snapshot, requested_quantity, message
     FROM bulk_enquiry_items WHERE bulk_enquiry_id = $1
     ORDER BY created_at, id`,
    [id],
  );

  return {
    id: row.id,
    name: row.contact_name,
    email: row.email,
    phone: row.phone_e164,
    company: row.company_name,
    message: row.message,
    status: row.status,
    allowedStatuses: [...allowedEnquiryTransitions(row.status)],
    submittedAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    closedAt: row.closed_at?.toISOString() ?? null,
    items: items.rows.map((i) => ({
      id: i.id,
      productName: i.product_name_snapshot,
      quantity: i.requested_quantity,
      message: i.message,
    })),
  };
}

export async function updateEnquiryStatus(id: string, body: unknown) {
  if (!isUuid(id)) {
    throw new EnquiryValidationError("The enquiry was not found.", 404);
  }
  await requireAdmin();
  await requirePermission("enquiries.view");
  const input = parseEnquiryStatusUpdate(body);
  await requirePermission(permissionForEnquiryStatus(input.status));

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ status: string }>(
      `SELECT status FROM bulk_enquiries WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (current.rowCount !== 1) {
      throw new EnquiryValidationError("The enquiry was not found.", 404);
    }
    const previous = current.rows[0].status;
    if (
      previous !== input.expectedStatus ||
      !allowedEnquiryTransitions(previous).includes(input.status)
    ) {
      throw new EnquiryValidationError(
        "The enquiry status has changed. Refresh the page and try again.",
        409,
      );
    }
    await client.query(
      `UPDATE bulk_enquiries
       SET status = $2, updated_at = now(),
           closed_at = CASE WHEN $2 = 'closed' THEN now() ELSE closed_at END
       WHERE id = $1`,
      [id, input.status],
    );
    await client.query("COMMIT");
    revalidatePath("/admin/enquiries");
    return { id, previousStatus: previous, status: input.status };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function getEnquiryApiError(error: unknown) {
  if (error instanceof AdminAuthorizationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof EnquiryValidationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof SyntaxError) {
    return { status: 400, message: "The request body must be valid JSON." };
  }
  if ((error as { code?: string } | null)?.code === "42501") {
    return {
      status: 503,
      message:
        "The application database role does not have permission to manage enquiries.",
    };
  }
  return { status: 500, message: "The enquiry status could not be updated." };
}
