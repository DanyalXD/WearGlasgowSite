# Wear Glasgow studio diary

The site uses the existing `wearglasgow` Firebase project, the `website-contact` Functions codebase in `us-central1`, and GitHub Pages. The public calendar is off until a studio admin publishes it. Google Calendar is optional.

## Enable Firebase for the studio

1. The public Firebase web SDK key for WearGlasgow Web is in `admin/config.js`. Keep private keys, OAuth secrets and passwords out of the website. Firebase Authentication needs the Identity Toolkit and Token Service APIs.
2. Google sign-in is enabled for `wearglasgow`, with `wearglasgow.co.uk` authorised. Keep email/password available for the separate booking app. The studio backend requires a verified Google sign-in, a matching Firebase UID, and an active `websiteStudioAdmins/UID` document with a lowercase `email` matching the token. The two studio accounts have been provisioned. Set `active` to false to revoke access. Both people must use a Google account with the exact authorised email. A Gmail alias or alternate address will not match.
3. Verify the deployed Firestore rules deny all client access to `websiteStudioAdmins`, `websiteStudioPrivate`, `websiteStudio` and `websiteEnquiries`. The checked-in rules deny these by default. The Functions runtime service account needs Firestore read/write access and Firebase Auth user lookup for revoked-token checks. Keep the separate room booking app's rules and admin records unchanged.
4. With Node 22 and Firebase CLI signed into the project, run these commands at the repository root. The existing email notification function needs redeployment to include preferred dates. Keep its existing Gmail secrets.

```sh
npm ci --prefix functions
node --test functions/*.test.js scripts/*.test.cjs
firebase deploy --project wearglasgow --only functions:website-contact:studioAdmin,functions:website-contact:studioAvailability,functions:website-contact:submitEnquiry,functions:website-contact:emailEnquiry
```

5. Publish the static site through its existing GitHub Pages workflow. Sign in at `https://wearglasgow.co.uk/admin/`. Save working days, hours and notice. Use **Preview** under **Availability** to test the customer calendar without sending an enquiry or publishing. **Customer calendar** saves immediately when switched on or off. Leave it off during private tests. A hidden calendar returns no public dates and rejects new dated requests, while general enquiries remain available. Verify in a signed-out browser that only date statuses appear. Test sign-in for each approved user and confirm a third account receives no diary or inbox data. Test one enquiry with a date and one without. Both use the same CONTACT_MAILBOX secret and Gmail sender. Dated enquiries have a calendar request subject with the date and use the existing notification trigger. No Google Calendar connection is needed for these emails. The contact form still works when the calendar is unpublished.

## Provision studio access with the Admin SDK

The operator script is only needed to provision missing records. Verify the rules in step 3 first. It requires the Functions dependencies and Google Application Default Credentials with permission to look up Firebase Auth users and write Firestore documents in `wearglasgow`. Keep credentials outside the repository. A Firebase CLI login alone does not configure Application Default Credentials.

Use existing, verified Firebase Authentication email addresses in place of the examples. Run the read-only check first.

```sh
node scripts/setup-studio.cjs studio@example.com developer@example.com
node scripts/setup-studio.cjs --apply studio@example.com developer@example.com
```

The script checks both accounts before writing, creates only missing records in one transaction and verifies them afterwards. A new diary starts unpublished with Google Calendar disconnected. Existing settings, booking records and disabled access stay untouched. The script stops if any requested account is missing, disabled or unverified.

Project permissions are managed separately in Google Cloud IAM. The designated developer already has the Owner role on the shared project. The studio inbox still requires its own UID record.

## Optional Google Calendar setup

A project owner does this once. Studio staff can then connect, refresh or disconnect their own primary calendar from the dashboard without developer access.

1. Enable Google Calendar API and configure the OAuth audience for the studio. Use a dedicated Web application OAuth client, separate from the Gmail desktop client. Request only `https://www.googleapis.com/auth/calendar.freebusy`. If an external app is in testing, add the studio account as a test user. Testing grants can expire after seven days. Complete any required verification for long-term access.
2. Add `https://wearglasgow.co.uk` and `https://www.wearglasgow.co.uk` as authorised JavaScript origins. The Google Identity Services code popup uses the calling origin as its redirect URI. Register matching origins as redirect URIs as needed. Put the public web client ID in `admin/config.js` as `googleClientId`.
3. Set `googleCalendar` in `functions/integrations.json` to true for the integration deployment and keep it enabled in future releases while the integration is active. This registers the two optional functions, which require the OAuth secret even for Firebase CLI discovery. At the interactive secret prompt enter a single JSON object with keys `clientId` and `clientSecret` containing the web client values. Keep this secret out of the repo. Cloud Scheduler runs every 15 minutes and may incur charges.

```sh
firebase functions:secrets:set STUDIO_CALENDAR_OAUTH --project wearglasgow
firebase deploy --project wearglasgow --only functions:website-contact:studioCalendar,functions:website-contact:refreshStudioCalendar
```

4. Publish the updated static configuration. In **Studio diary**, select **Connect Google Calendar**, choose the intended studio Google account and allow availability access. Use **Sync now** to verify a test busy period and check the public form. **Disconnect** deletes Firebase's stored refresh token and busy summaries. To revoke the Google grant itself, use [Google Account connections](https://myaccount.google.com/connections). Check for other services sharing the Google project before revoking. If Google does not return a refresh token on reconnect, review the previous grant there.

## Studio workflow

- The diary shows the next 180 days in Glasgow time. Defaults are Monday to Friday, 09:00–17:00, with one calendar day's notice. Date overrides apply to an inclusive range. Choose **Usual hours** to remove an override.
- Google supplies busy intervals for the primary calendar only. The server retains only date summaries and a server-only refresh token. A partially busy day becomes limited. A full working day becomes unavailable. Failed syncs or results older than an hour keep closed dates blocked and mark other open dates limited. The diary never creates Google events.
- Customers can request available or limited dates, or enquire without a date. Approving reserves the day for one project. Cancelling releases the reservation subject to normal limits. Completing retains the reservation. Reply opens the email app. Decisions do not automatically email the customer.
- The public endpoint returns only dates and statuses. A transaction checks availability during submission and again at approval. The studio email notification and contact rate limits still apply.

## Invoices

Deploy the private endpoint from the same tested revision as the admin site with
`firebase deploy --project wearglasgow --only functions:website-contact:studioInvoices`.
No billing data needs seeding. Existing rules must deny direct Firestore access to
`websiteInvoices`, `websiteInvoiceTemplates` and `websiteStudioPrivate`. Both studio
admins share the invoice history and number sequence. Each admin has a personal
email template. Autofill uses saved invoices only. The dashboard reads enquiry
names, dates and decisions for counts, activity and upcoming bookings.

- New drafts receive the next WG number on first save. Enter the correct business
  identity, contact details, payment terms and client details before issuing.
  Amounts use GBP. Unit prices exclude VAT. Include VAT is off for new invoices.
  Switching it on requires a VAT registration number and applies one editable rate.
- History is newest number first. The list, filters, totals and autofill use the
  loaded invoices. Load older invoices in groups of 50 when needed. New invoices
  reuse studio details. Duplicate copies a saved invoice with new dates and number.
- Download PDF and Send invoice save edits and generate a new PDF in memory.
  Firestore holds invoice data, payment records and templates. Exports downloaded to your
  device or added to messages are subject to your device and mail storage settings.
- Use Email template to insert fields like `{{client}}`, `{{number}}`, `{{total}}`,
  `{{paid}}`, `{{balance}}` and `{{due}}`.
  **Copy address & share PDF** copies the client’s email address before opening
  the share sheet. Choose a mail app and paste the address into **To**. Check the
  message and PDF because some apps only accept the file.
  **Open pre-filled email** fills the recipient, subject and message. Download
  and attach the PDF manually. A compatible mail app can also open the .eml
  draft with both the recipient and attachment. Review before sending.
  Choose **Mark as sent** in the editor or the draft’s three-dot menu in
  Invoice history. Confirming locks the invoice against edits without sending mail.

## Dashboard and payments

- **Home** shows the last six months of payments by date received in Glasgow.
  Select a month to see its total. Outstanding includes all sent invoices with a
  balance. Overdue is the portion still due after the due date. Drafts are excluded.
  Use Refresh to pick up another admin’s changes immediately.
- The dashboard shows up to five unpaid balances in due-date order and five
  approved bookings from today onwards. Enquiry counts cover the current month.
  Recent activity combines this month’s enquiries with invoice and payment events.
- Select a balance or choose **Invoices → ••• → Record payment**. Enter the
  amount received, date and method. A deposit or part payment leaves the rest
  outstanding. This is a manual record. No money moves and no email is sent.
- Use **Void** in the payment history to correct an entry, then add the correct
  amount. The original record and correction stay on the invoice in Firestore.
  A void removes the entry from totals and does not issue a refund.
- Download a fresh PDF or prepare a new email to show an updated balance.
  Existing email templates keep their wording. Use `{{balance}}` for the amount
  still due and `{{total}}` for the original invoice total.

## Install Wear Studio

Open https://wearglasgow.co.uk/admin/ in a regular browser window. In **Settings**, choose **Install app** when offered. On Android, Chrome also offers **Add to Home screen → Install** in its menu. On iPhone or iPad, use Safari’s **Share → Add to Home Screen**. Launch the installed app and sign in with an approved account if prompted.

The manifest and service worker are scoped to `/admin/`. The app needs internet access. The worker provides a static retry screen for failed page loads and does not store customer records, invoices, tokens or PDFs. No Firebase deployment is required to update the app shell.
