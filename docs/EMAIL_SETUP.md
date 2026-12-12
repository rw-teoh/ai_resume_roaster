# Authentication email setup

Registration does not send email or verify mailbox ownership. It checks address format and domain DNS only. The backend sends password-reset links through Resend or Brevo; Gmail SMTP is not implemented. Password reset remains hidden in the sign-in UI until a supported sender and `PUBLIC_APP_URL` are configured. Without a provider, no email is sent and no reset token is printed to the backend console.

## Recommended: Resend

Resend's published Free plan currently includes 3,000 emails per month with a limit of 100 per day. This is appropriate for a small app's verification and reset messages. Sending requires a domain verified in Resend; use a dedicated sending subdomain if possible.

1. Create a Resend account at [resend.com](https://resend.com/).
2. In the Resend dashboard, add a domain or subdomain that you control.
3. Add the exact DNS records Resend displays (DKIM and SPF; copy record names and values verbatim). Wait until the dashboard reports the domain as verified.
4. Create an API key with permission to send email.
5. In `backend/.env`, set:

   ```dotenv
   EMAIL_PROVIDER=resend
   RESEND_API_KEY=<your Resend API key>
   EMAIL_FROM=AI Resume Roaster <auth@your-verified-sending-domain.example>
   ```

   Replace the sender with an address on the domain you verified. Keep the key only in the backend environment; do not put it in `frontend/.env` or commit it.
6. Set `PUBLIC_APP_URL` to the public HTTPS address of the app, restart the backend, and test a password-reset link for an existing test account. Registration itself does not send an email.

Resend's Free plan has a 100-email daily cap; sending beyond the plan's limits may require upgrading. Recheck the provider page before production because limits can change.

## Alternative: Brevo

Brevo currently advertises up to 300 emails per day on its Free plan after the sending account is approved. Account approval is required before sending. Create and verify a sender/domain in Brevo, create an API key, then set:

```dotenv
EMAIL_PROVIDER=brevo
BREVO_API_KEY=<your Brevo API key>
EMAIL_FROM=auth@your-verified-sending-domain.example
```

Brevo's sending and approval conditions can change; confirm the current dashboard limits before relying on it.

## Local development without a provider

Leave `EMAIL_PROVIDER` blank. The app hides “Forgot password” and the reset endpoint returns `EMAIL_NOT_CONFIGURED`. There is no development console fallback. Email addresses entered during registration are checked for syntax and domain DNS only; mailbox ownership is not confirmed.

## Current provider limits and setup references

Checked 2026-12-12:

- [Resend pricing](https://resend.com/pricing): 3,000 emails/month, 100/day on Free.
- [Resend: Add and verify a domain](https://resend.com/docs/add-a-domain): domain verification and the DNS records required for sending.
- [Brevo pricing](https://www.brevo.com/pricing/): up to 300/day on Free after account approval.
- [Google app passwords](https://support.google.com/mail/answer/185833): Google requires 2-Step Verification to create an app password. Gmail SMTP is not supported by this application, and no Gmail sending quota is claimed here.

Provider quotas are account-level offers, not guarantees that an account is eligible to send immediately. Check the linked provider pages for current terms before production use. Provider email is used only for password reset; it is not part of registration or email-address validation.
