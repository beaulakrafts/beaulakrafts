import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { countUnprotectedPhotos, getImageLibrary } from "@/lib/image-library";
import { AdminShell } from "../_components/admin-shell";
import { ImageLibrary } from "./image-library";

export const metadata: Metadata = {
  title: "Images | BeaulaKrafts Admin",
  description: "Upload photos and reuse them on products.",
  robots: { index: false, follow: false },
};

export default async function ImagesPage() {
  let images;
  let unprotected = 0;
  try {
    [images, unprotected] = await Promise.all([getImageLibrary(), countUnprotectedPhotos()]);
  } catch (error) {
    if (error instanceof AdminAuthorizationError) notFound();
    throw error;
  }
  return (
    <AdminShell>
      <ImageLibrary initialImages={images} unprotected={unprotected} />
    </AdminShell>
  );
}
