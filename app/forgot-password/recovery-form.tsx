"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestRecoveryAction } from "./actions";

export function RecoveryForm() {
  const [state, action, pending] = useActionState(requestRecoveryAction, { submitted: false, message: null });
  if (state.submitted) return <div className="stack" role="status">
    <p>{state.message}</p>
    <Link className="button" href="/login">Back to sign in</Link>
  </div>;
  return <form action={action} className="stack login-form">
    <label className="field" htmlFor="recoveryEmail">
      <span>Email address</span>
      <input id="recoveryEmail" name="email" type="email" autoComplete="email" autoCapitalize="none" maxLength={254} required />
    </label>
    {state.message ? <p className="error" role="alert">{state.message}</p> : null}
    <button className="button" type="submit" disabled={pending}>{pending ? "Requesting…" : "Send me a new link"}</button>
    <Link href="/login">Back to sign in</Link>
  </form>;
}
