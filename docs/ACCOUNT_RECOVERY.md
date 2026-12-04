# CSS Store account recovery without Commerce changes

Account setup invitations and ordinary password resets use native Magento reset tokens. Never make tokens permanent or bypass Magento security. Native guest requestPasswordResetEmail is used for password recovery; resetPassword remains the existing native completion operation.

The login and password setup pages link to /forgot-password. Old query-token invitations still work. New recovery emails can use a fragment token so the reset token is absent from the initial HTTP request; the recipient supplies their email in the password setup form. Both recovery pages are noindex, no-store and no-referrer. The application never logs addresses, tokens or raw recovery errors. Existing proxy/access logging of legacy query-string links must be checked/redacted on the host separately; the new fragment link avoids adding to that exposure.

## Magento Admin changes — manual, after the Store release

1. Stores > Configuration > Customers > Customer Configuration > Password Options: review Recovery Link Expiration Period (hours); 24 is a proposed value, not a requirement to shorten a longer approved policy. This applies globally to native reset tokens. Keep native reset rate limits and CAPTCHA/reCAPTCHA enabled as configured.
2. Marketing > Communications > Email Templates: open the currently assigned **CSS account invitation** template. Retain the existing secure button and add:
   ```html
   <p style="font-size:14px;line-height:22px;">Has your setup link expired?
     <a href="https://store.csscdn.co.uk/forgot-password">Request a new secure link</a>.</p>
   ```
3. Review **Forgot Email Template** at the exact website/store scope. If Hyva shares that template, preserve the existing native Magento reset button and append this CSS Store alternative; do not replace the native button or change its URL:
   ```html
   <p style="font-size:14px;line-height:22px;">Using CSS Store?
     <a href="https://store.csscdn.co.uk/reset-password#token={{var customer.rp_token|escape}}">Set your password in CSS Store</a>.</p>
   <p style="font-size:13px;line-height:20px;">If the link has expired,
     <a href="https://store.csscdn.co.uk/forgot-password">request a new link</a>.</p>
   ```
   Native Magento 2.4.7 password_reset_confirmation.html already uses customer.rp_token. This addition deliberately omits the email address from the URL and keeps the existing native Hyva path. Save a separate template or modify only the approved scope; verify actual rendered email, including fragment preservation by the mail client. If native template rejects the added variable/link, retain the original and use the Magento reset button followed by CSS Store sign-in until qualified. No need to deploy Commerce.
4. Native security protections may require a CAPTCHA challenge not currently implemented in CSS Store, or throttle a shared proxy IP. Never disable or bypass them to pass tests. If native GraphQL rejects recovery, use the existing Magento-hosted forgot password form, or qualify the required headless CAPTCHA UI separately.

## Acceptance
- Run typecheck, lint, focused and full tests and build.
- With consenting test accounts on the correct website, request a fresh link from login and from a deliberately expired invitation, verify delivery, follow the CSS Store link, set password, then sign in. Verify second-use/expired token is rejected and previous token cannot be reused. Verify ordinary Hyva recovery still works.
- Test invalid address syntax and generic same public copy for valid/unknown/locked/rate-limited/backend-failed emails. The additional local per-process limit is 1 request/email/minute and 20 total/minute; Magento remains authoritative and a shared IP can hit its limit earlier. This is not a distributed rate limiter or guarantee against timing-based enumeration.
- Do not expose raw URLs or tokens in acceptance evidence. Confirm the fragment is not in access logs. Review logging of old invitation query URLs; configure redaction if required.
- No live Magento CLI/database access, no new queue, no new credentials, no writes until the attended test.
