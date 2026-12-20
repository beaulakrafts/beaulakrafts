"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { accountRequest } from "@/lib/account-request";

export function AccountSignIn() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function sendCode() {
    setBusy(true);
    setError("");
    setMessage("");
    const result = await accountRequest("code", { email });
    setBusy(false);
    if (result.error) return setError(result.error);
    setRequestId(result.requestId ?? "");
    setCodeSent(true);
    setMessage("We've sent a 6-digit code to your email. It can take a minute. Check your spam folder too.");
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    const code = new FormData(event.currentTarget).get("code");
    setBusy(true);
    setError("");
    const result = await accountRequest("sign-in", { email, code, requestId });
    if (!result.error) return router.refresh();
    setBusy(false);
    setMessage("");
    setError(result.error);
  }

  return (
    <>
      <header className="checkout-heading">
        <h1>Your account</h1>
        <p>See your orders and save your address for next time. Use the email address you order with.</p>
      </header>
      <form
        className="checkout-summary track-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void (codeSent ? signIn(event) : sendCode());
        }}
      >
        {codeSent ? (
          <>
            <p role="status">{message || `Type the code we sent to ${email}.`}</p>
            <div className="checkout-fields">
              <label>6-digit code
                <input autoComplete="one-time-code" autoFocus inputMode="numeric" key="code" maxLength={10} name="code" required />
              </label>
            </div>
          </>
        ) : (
          <div className="checkout-fields">
            <label>Email address
              <input autoComplete="email" key="email" maxLength={254} name="email"
                onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />
            </label>
          </div>
        )}
        <button className="button button-dark" disabled={busy} type="submit">
          {busy ? "Please wait…" : codeSent ? "Sign in" : "Email me a code"}
        </button>
        {error && <p role="alert">{error}</p>}
        {codeSent && (
          <p className="account-links">
            <button className="text-button" disabled={busy} onClick={() => void sendCode()} type="button">Send a new code</button>
            <button className="text-button" disabled={busy} type="button"
              onClick={() => { setCodeSent(false); setError(""); setMessage(""); }}>Use another email</button>
          </p>
        )}
      </form>
      <p className="order-link">
        There&apos;s no password, and you don&apos;t need an account to order. You can also{" "}
        <Link href="/track-order">track an order</Link> with its order number.
      </p>
    </>
  );
}
