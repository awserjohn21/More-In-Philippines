import { Box, Divider, Link, Stack, Typography } from "@mui/material";
import { useBrandingState, useProductName } from "../States/BrandingState";

/**
 * The privacy notice itself, with no page chrome.
 *
 * Kept separate from the `/privacy` page wrapper so the notice can be rendered anywhere,
 * including outside the Router.
 *
 * **Keep it free of react-router.** It once rendered beside `<Routes />` with no router context,
 * where a `RouterLink` or `useNavigate` white-screened the whole application (`1460908f`). This
 * is also why `PublicNav` stays in the page wrapper rather than here: it calls `useNavigate`.
 *
 * Written to be jurisdiction-neutral. The product is deployed by independent Hosts in
 * different countries, so the notice describes what the software does — which is the same
 * everywhere — and points people to their own regulator rather than naming one country's law
 * as though it were universal. Local specifics belong in the Host's own annex.
 *
 * Statements here are load-bearing and stop being true if the behaviour changes. The ones
 * tied to a particular default are marked in the source with what governs them.
 */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box component="section">
      <Typography variant="h5" component="h2" sx={{ fontWeight: 600, mb: 1 }}>
        {title}
      </Typography>
      <Stack spacing={1.25}>{children}</Stack>
    </Box>
  );
}

function P({ children }: { children: React.ReactNode }) {
  return (
    <Typography variant="body2" color="text.secondary">
      {children}
    </Typography>
  );
}

/** The Host's registered details from Branding; a neutral line until they are filled in. */
function Operator() {
  const productName = useProductName();
  const org = useBrandingState((s) => s.branding.privacy_org_name);
  const address = useBrandingState((s) => s.branding.privacy_org_address);
  const contact = useBrandingState((s) => s.branding.privacy_contact_name);
  const email = useBrandingState((s) => s.branding.privacy_contact_email);

  if (!org && !email) {
    return (
      <P>
        <strong>{productName}</strong> is responsible for your personal information on this
        service. The operator&apos;s registered name, address and privacy contact have not been
        published here yet; until they are, ask through the support channel in the application.
      </P>
    );
  }
  return (
    <>
      <P>
        <strong>{org ?? productName}</strong>
        {org && org !== productName ? <>, which operates {productName},</> : null} is responsible
        for your personal information on this service.
      </P>
      <Box
        sx={{ borderLeft: "3px solid", borderColor: "divider", pl: 1.5, py: 0.25 }}
        data-testid="privacy-operator"
      >
        {org && <Typography variant="body2" sx={{ fontWeight: 600 }}>{org}</Typography>}
        {address && (
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "pre-line" }}>
            {address}
          </Typography>
        )}
        {(contact || email) && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: address || org ? 1 : 0 }}>
            Privacy contact: {contact}
            {contact && email ? " · " : null}
            {email && <Link href={`mailto:${email}`}>{email}</Link>}
          </Typography>
        )}
      </Box>
    </>
  );
}

export default function PrivacyNoticeContent({ heading = true }: { heading?: boolean }) {
  const productName = useProductName();

  return (
    <Stack spacing={3}>
      {heading && (
        <Box>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 800 }}>
            Privacy Notice
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            How {productName} handles your personal information.
          </Typography>
        </Box>
      )}

      <Divider />

      <Section title="Who is responsible for your data">
        <Operator />
        <P>
          Each deployment of this software is operated independently and may be in a different
          country, so {productName} — not the software's authors — is accountable for your data
          and is who you contact about it.
        </P>
      </Section>

      <Section title="How you sign in">
        <P>
          There are no passwords and no email addresses. You are identified by a cryptographic
          public key. When you sign in, the server sends a challenge, your browser signs it with
          your private key, and the server checks the signature.
        </P>
        <P>
          <strong>Your private key is never sent to the server.</strong> If you sign in by
          entering a private key, it is stored in your own browser so you are not asked for it
          again. It stays on your device. If you use a browser extension to sign in, the key
          never leaves the extension.
        </P>
      </Section>

      <Section title="What we collect, and why">
        <P>
          <strong>Account</strong> — your public key, your role, when the account was created,
          and when you last signed in. Needed to operate the service.
        </P>
        <P>
          <strong>Legal aid applications</strong> — if you apply for free legal assistance you
          submit supporting documents and a form containing personal, household and financial
          details. A reviewing lawyer reads these to decide the application. This is sensitive
          information and is handled only for that purpose.
        </P>
        <P>
          <strong>Lawyer verification</strong> — lawyers submit a sworn statement, professional
          identification and a verification photograph, so {productName} can confirm they are
          entitled to practise.
        </P>
        <P>
          <strong>Consultations</strong> — bookings, and the documents you and your lawyer draft
          together during a session.
        </P>
        <P>
          <strong>Support reports</strong> — if you report a problem, the report includes
          technical context about your browser and recent errors, so the fault can be found.
        </P>
        <P>
          <strong>Security records</strong> — failed sign-in attempts and administrative actions
          are logged, so misuse of the service can be detected and investigated.
        </P>
      </Section>

      <Section title="Your messages and calls">
        <P>
          {/* True while CHAT_TRANSPORT and ROOM_CHAT_TRANSPORT default to "mls" in
              src/config/api.ts. If a deployment sets either to "websocket", the first sentence
              below becomes false and this notice must change with it. */}
          <strong>Messages are end-to-end encrypted.</strong> Chat between you and your lawyer —
          both in a consultation and outside one — is encrypted on your device and decrypted on
          theirs. The servers carry the encrypted data and cannot read it. Neither
          {productName} nor anyone operating the service can produce the contents of those
          messages, including if compelled to.
        </P>
        <P>
          <strong>Video and audio are not recorded by the service.</strong> Calls travel
          directly between participants where the network allows; where it does not, they are
          relayed through a server that passes the encrypted stream along without being able to
          read it.
        </P>
        <P>
          <strong>A participant can record a call on their own device.</strong> If someone does,
          everyone else is shown a notice naming what is being captured and may leave the call
          at that point. The resulting file is saved to that person's own computer; the service
          neither receives nor keeps a copy.
        </P>
      </Section>

      <Section title="Information that becomes public">
        <P>
          Lawyers' public profiles — name, biography, practice details — are published to a
          public, decentralised network so that they remain the lawyer's own and are not locked
          inside this platform. <strong>This information is public, permanent, and outside
          {productName}'s control once published.</strong> Servers operated by third parties
          worldwide may store and redistribute it, and it cannot reliably be deleted afterwards.
        </P>
        <P>
          This applies to lawyer profiles only. Clients' details are never published this way.
        </P>
      </Section>

      <Section title="Who else sees your data">
        <P>
          No advertising networks, no analytics providers, no data brokers. Your data is not
          sold, rented or shared for marketing.
        </P>
        <P>
          Documents and images you upload are stored with a cloud storage provider engaged by
          {productName}. Calls that cannot connect directly are relayed through a server
          {productName} operates. The public network described above carries encrypted messages
          and lawyers' public profiles.
        </P>
        <P>
          {productName} may disclose information where the law requires it. It cannot
          disclose message contents it is unable to read.
        </P>
      </Section>

      <Section title="Where your data is held">
        <P>
          {productName}'s servers and cloud storage may be located in a different country
          from your own, and your information may be transferred there and processed there. The
          Host named above can tell you which country, and what safeguards apply to that
          transfer under your local law.
        </P>
      </Section>

      <Section title="What is stored in your browser">
        <P>
          <strong>Sign-in cookie</strong> — keeps you signed in for up to 30 days. It cannot be
          read by scripts and is sent only over an encrypted connection. Without it you cannot
          stay signed in. This is necessary for the service to work and cannot be declined
          separately from using it.
        </P>
        <P>
          <strong>Your account details and encryption keys</strong> — held on your device so
          your messages can be decrypted and your session restored. These are stored unencrypted
          in your browser's storage: anyone with access to your unlocked device, or to your
          browser profile, can read them. Use a device you control, and sign out on a shared
          one.
        </P>
        <P>
          <strong>Diagnostics (optional)</strong> — call quality statistics, kept locally so a
          problem you report can be investigated. Off by default; collected only when you turn
          them on, for example through a diagnostics link support sends you.
        </P>
      </Section>

      <Section title="How long it is kept">
        <P>
          Files shared in chat are withdrawn from active storage after 7 days without access and
          permanently erased about 6 months after that. Account records, applications and case
          documents are kept while your account is active and for as long as professional and
          legal obligations require — for legal records this is typically years, not months, and
          is set by {productName}.
        </P>
        <P>
          The full schedule is maintained by {productName}; ask the privacy contact named
          above for the current version.
        </P>
      </Section>

      <Section title="Children">
        <P>
          This service is intended for adults. Where a minor needs legal assistance, their
          application should be made by a parent, guardian or the lawyer acting for them. If you
          believe a child has created an account directly, tell the privacy contact above so it
          can be dealt with.
        </P>
      </Section>

      <Section title="Your rights">
        <P>
          Wherever you are, you can generally expect to: be told what information is held about
          you and obtain a copy; have inaccurate information corrected; object to how it is
          used; ask for it to be deleted or restricted; and receive it in a portable form. The
          exact rights, and how quickly they must be answered, depend on the law where you and
          {productName} are located.
        </P>
        <P>
          To exercise any of these, contact the privacy contact above. If you are not
          satisfied, you can complain to the data protection authority for your country; the
          Host named above can tell you which authority regulates them and how to reach it.
        </P>
        <P>
          Two limits worth stating plainly. Message contents cannot be produced, corrected or
          deleted on request, because they are encrypted and unreadable to {productName} —
          delete them on your own device. Information already published to the public network
          described above cannot be recalled.
        </P>
      </Section>

      <Section title="If something goes wrong">
        <P>
          If a breach occurs that is likely to put you at risk, {productName} will notify the
          relevant authority and the people affected without undue delay, and in any case within
          the period its local law requires — commonly 72 hours from becoming aware of it.
        </P>
      </Section>

      <Section title="Changes to this notice">
        <P>
          Material changes will be announced in the application. This page always reflects the
          version currently in force.
        </P>
      </Section>
    </Stack>
  );
}
