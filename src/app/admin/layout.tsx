import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  AdminAuthorizationError,
  requireAdmin,
} from "@/lib/admin-auth";
import { Inter } from "next/font/google";
import "./admin.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Store Admin | BeaulaKrafts",
  description: "BeaulaKrafts store administration workspace.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AdminLayout({
  children,
}: LayoutProps<"/admin">) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      if (error.status === 401) {
        redirect("/api/auth/signin?callbackUrl=%2Fadmin");
      }

      if (error.status === 403) {
        return (
          <div className={`admin-route ${inter.variable}`}>
            <main className="admin-page" role="alert">
              <h1>Access denied</h1>
              <p>You do not have permission to access this admin area.</p>
            </main>
          </div>
        );
      }
    }

    throw error;
  }

  return <div className={`admin-route ${inter.variable}`}>{children}</div>;
}
