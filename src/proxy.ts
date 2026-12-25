import { NextResponse, type NextRequest } from "next/server";
import { isAllowedPhotoReferrer } from "@/lib/photo-referrer";

// Runs before every photo request, cached or not, so other websites cannot
// show our photos (hotlink protection).
export function proxy(request: NextRequest) {
  if (!isAllowedPhotoReferrer(request.headers.get("referer"))) {
    return new NextResponse("Photos from beaulakrafts.com can only be shown on beaulakrafts.com.", {
      status: 403,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  return NextResponse.next();
}

export const config = { matcher: "/media/:path*" };
