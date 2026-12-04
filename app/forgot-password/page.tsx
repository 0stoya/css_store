import Image from "next/image";
import { RecoveryForm } from "./recovery-form";

export const metadata = {
  title: "Request a new password link",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ForgotPasswordPage() {
  return <main className="login-page">
    <section className="login-shell" aria-labelledby="recovery-heading">
      <div className="login-brand-panel">
        <Image className="login-logo" src="/css-logo.png" alt="Chelmsford Safety Supplies" width={420} height={112} priority />
        <div className="login-welcome"><h2>Welcome to your account</h2></div>
      </div>
      <div className="login-form-panel">
        <div className="login-form-content">
          <header className="login-form-header">
            <p className="eyebrow">Account access</p>
            <h1 id="recovery-heading">Request a new link</h1>
            <p>Forgot your password or has your account setup link expired? Enter your email address to request a fresh secure link.</p>
          </header>
          <RecoveryForm />
        </div>
      </div>
    </section>
  </main>;
}
