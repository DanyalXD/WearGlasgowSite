# Wear Glasgow studio diary

The site uses the existing `wearglasgow` Firebase project, the `website-contact` Functions codebase in `us-central1`, and GitHub Pages. The public calendar is off until a studio admin publishes it. Google Calendar is optional.

## Enable Firebase for the studio

1. In [Wear Glasgow project settings](https://console.firebase.google.com/project/wearglasgow/settings/general), select the studio web app or register a web app in this project. In `admin/config.js`, set `apiKey` to the public web SDK API key. Keep private keys, OAuth secrets and passwords out of the website. Allow the site's domains if the web key has website restrictions. Firebase Authentication needs the Identity Toolkit and Token Service APIs.
2. Enable email/password in [Authentication](https://console.firebase.google.com/project/wearglasgow/authentication/providers). Create or select the studio account and copy its UID. In [Firestore](https://console.firebase.google.com/project/wearglasgow/firestore), create `websiteStudioAdmins/UID` with boolean field `active` set to true, using the actual UID. Only trusted staff should have this access. To remove access, set active to false. All studio admins can read project enquiries, edit dates and manage the shared connection.
3. Verify the deployed Firestore rules deny all client access to `websiteStudioAdmins`, `websiteStudioPrivate`, `websiteStudio` and `websiteEnquiries`. The checked-in rules deny these by default. The Functions runtime service account needs Firestore read/write access and Firebase Auth user lookup for revoked-token checks. Keep the separate room booking app's rules and admin records unchanged.
4. With Node 22 and Firebase CLI signed into the project, run these commands at the repository root. The existing email notification function needs redeployment to include preferred dates. Keep its existing Gmail secrets.

```sh
npm ci --prefix functions
node --test functions/*.test.js scripts/*.test.cjs
firebase deploy --project wearglasgow --only functions:website-contact:studioAdmin,functions:website-contact:studioAvailability,functions:website-contact:submitEnquiry,functions:website-contact:emailEnquiry
```

5. Publish the static site through its existing GitHub Pages workflow. Sign in at `https://wearglasgow.co.uk/admin/`. Set working days, opening hours and notice, then tick **Show availability on the website** and save. Verify in a signed-out browser that only date statuses appear. Test one enquiry with a date and one without. The contact form still works when the calendar is unpublished.

## Provision studio access with the Admin SDK

As an alternative to creating the records by hand in step 2, use the included operator script after verifying the rules in step 3. It requires the Functions dependencies and Google Application Default Credentials with permission to look up Firebase Auth users and write Firestore documents in `wearglasgow`. Keep credentials outside the repository. A Firebase CLI login alone does not configure Application Default Credentials.

Use existing, verified Firebase Authentication email addresses in place of the examples. Run the read-only check first.

```sh
node scripts/setup-studio.cjs studio@example.com developer@example.com
node scripts/setup-studio.cjs --apply studio@example.com developer@example.com
```

The script checks both accounts before writing, creates only missing records in one transaction and verifies them afterwards. A new diary starts unpublished with Google Calendar disconnected. Existing settings, booking records and disabled access stay untouched. The script stops if any requested account is missing, disabled or unverified.

Project permissions are managed separately in Google Cloud IAM. For a designated project administrator, grant **Firebase Admin** (`roles/firebase.admin`) on `wearglasgow` and verify the binding. This role covers Firebase services across the whole project. The studio inbox still requires its own UID record.

## Optional Google Calendar setup

A project owner does this once. Studio staff can then connect, refresh or disconnect their own primary calendar from the dashboard without developer access.

1. Enable Google Calendar API and configure the OAuth audience for the studio. Use a dedicated Web application OAuth client, separate from the Gmail desktop client. Request only `https://www.googleapis.com/auth/calendar.freebusy`. If an external app is in testing, add the studio account as a test user. Testing grants can expire after seven days. Complete any required verification for long-term access.
2. Add `https://wearglasgow.co.uk` and `https://www.wearglasgow.co.uk` as authorised JavaScript origins. The Google Identity Services code popup uses the calling origin as its redirect URI. Register matching origins as redirect URIs as needed. Put the public web client ID in `admin/config.js` as `googleClientId`.
3. At the interactive secret prompt enter a single JSON object with keys `clientId` and `clientSecret` containing the web client values. Keep this secret out of the repo. Cloud Scheduler runs every 15 minutes and may incur charges.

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
