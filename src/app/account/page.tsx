import type { Metadata } from "next";
import { AccountHome } from "@/components/account-home";
import { AccountSignIn } from "@/components/account-sign-in";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { accountOrders, lastOrderDetails } from "@/lib/customer-account";
import { currentCustomer } from "@/lib/customer-session";
import { db } from "@/lib/db";
import { getPublicCategories } from "@/lib/public-catalog";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata: Metadata = {
  title: "Your account | BeaulaKrafts",
  description: "See your BeaulaKrafts orders and save your details for next time.",
  robots: { index: false, follow: false },
};

// Shows one customer's own orders, so it is never saved for anyone else.
export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const [categories, customer] = await Promise.all([getPublicCategories(), currentCustomer()]);
  const [orders, suggested] = customer
    ? await Promise.all([
        accountOrders(db, customer.email),
        customer.details ? null : lastOrderDetails(db, customer.email),
      ])
    : [[], null];
  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <main className="checkout-page order-page">
        {customer
          ? <AccountHome details={customer.details} email={customer.email} orders={orders} suggested={suggested} />
          : <AccountSignIn />}
      </main>
      <Footer categories={categories} />
    </>
  );
}
