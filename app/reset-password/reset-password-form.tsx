"use client";

import Link from "next/link";
import { useActionState, useSyncExternalStore } from "react";
import { setPasswordAction } from "./actions";

// New recovery emails put the token in a URL fragment. It stays out of
// the initial HTTP request; existing query-string invitations still work.
function subscribeHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}
function fragmentToken() {
  const values = new URLSearchParams(window.location.hash.slice(1)).getAll("token");
  const token = values.length === 1 ? values[0] : "";
  return /^[A-Za-z0-9_-]{1,255}$/.test(token) ? token : "";
}
const noFragment = () => "";

export function PasswordSetup({ email, queryToken }: { email: string; queryToken: string }) {
  const fromFragment = useSyncExternalStore(subscribeHash, fragmentToken, noFragment);
  const token = queryToken || fromFragment;
  if (!token || (queryToken && fromFragment && queryToken !== fromFragment)) {
    return <div className="stack">
      <p className="muted">If your link is missing, incomplete or expired, request a fresh password setup link.</p>
      <Link className="button" href="/forgot-password">Request a new link</Link>
      <Link href="/login">Back to sign in</Link>
    </div>;
  }
  return <ResetPasswordForm email={email} token={token} />;
}

export function ResetPasswordForm({ email, token }: { email: string; token: string }) {
  const [state, action, pending] = useActionState(setPasswordAction, { success: false, error: null });

  if (state.success) {
    return <div className="stack" role="status">
      <p>Your password has been set. You can now sign in with your email address.</p>
      <Link className="button" href="/login">Sign in</Link>
    </div>;
  }

  return <form action={action} className="stack login-form" autoComplete="on">
    <input type="hidden" name="resetPasswordToken" value={token} />
    <label className="field" htmlFor="setupEmail">
      <span>Email address</span>
      <input id="setupEmail" name="email" type="email" defaultValue={email} maxLength={254} autoComplete="email" autoCapitalize="none" required />
    </label>
    <label className="field" htmlFor="setupPassword">
      <span>New password</span>
      <input id="setupPassword" name="newPassword" type="password" autoComplete="new-password" minLength={8} maxLength={256} required />
    </label>
    <label className="field" htmlFor="setupConfirmPassword">
      <span>Confirm password</span>
      <input id="setupConfirmPassword" name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={256} required />
    </label>
    {state.error ? <p className="error" role="alert">{state.error}</p> : null}
    <button className="button" type="submit" disabled={pending}>{pending ? "Setting password…" : "Set password"}</button>
    <Link href="/forgot-password">Link expired? Request a new link</Link>
    <Link href="/login">Back to sign in</Link>
  </form>;
}
