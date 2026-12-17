import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getImageLibrary } from "@/lib/image-library";
import { AdminShell } from "../_components/admin-shell";
import { ImageLibrary } from "./image-library";

export const metadata: Metadata = {
  title: "Images | BeaulaKrafts Admin",
  description: "Upload photos and reuse them on products.",
  robots: { index: false, follow: false },
};

export default async function ImagesPage() {
  let images;
  try {
    images = await getImageLibrary();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) notFound();
    throw error;
  }
  return (
    <AdminShell>
      <ImageLibrary initialImages={images} />
    </AdminShell>
  );
}
