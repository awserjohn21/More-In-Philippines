import { Box, Container, Divider, Link, Paper, Stack, Typography } from "@mui/material";
import PublicNav from "../Misc/PublicNav";
import { useProductName } from "../States/BrandingState";

/**
 * Privacy notice, as required of a personal information controller by the Data Privacy Act of
 * 2012 (RA 10173) and its IRR.
 *
 * Written against what the code actually does, not against a template. Several statements here
 * are load-bearing and will stop being true if the corresponding behaviour changes — each is
 * marked in the source with the file that governs it, so a change there has a reason to come
 * back and fix this page.
 *
 * Operator-specific fields (the Host's legal name, address, and Data Protection Officer) are
 * marked PLACEHOLDER. A Host deploying this instance must fill them in: an unnamed controller
 * and an unreachable DPO are themselves breaches of the Act, so shipping this page as-is is
 * not a neutral act.
 */

const SECTION_SPACING = 3;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box component="section">
      <Typography variant="h6" component="h2" sx={{ fontWeight: 700, mb: 1 }}>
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

export default function PrivacyNotice() {
  const productName = useProductName();

  return (
    <>
      <PublicNav />
      <Container maxWidth="md" sx={{ py: { xs: 4, md: 6 } }}>
        <Paper variant="outlined" sx={{ p: { xs: 2.5, md: 4 }, borderRadius: 2 }}>
          <Stack spacing={SECTION_SPACING}>
            <Box>
              <Typography variant="h4" component="h1" sx={{ fontWeight: 800 }}>
                Privacy Notice
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                How {productName} handles your personal information, under the Data Privacy Act
                of 2012 (Republic Act No. 10173).
              </Typography>
            </Box>

            <Divider />

            <Section title="Who is responsible for your data">
              <P>
                <strong>PLACEHOLDER — the Host operating this instance must complete this.</strong>{" "}
                The personal information controller is the law office or organisation running
                this deployment. Their registered name, address, and the contact details of
                their Data Protection Officer belong here.
              </P>
              <P>
                {productName} is software. Each deployment is operated independently, and the
                organisation you are dealing with — not the software's authors — is accountable
                for your data.
              </P>
            </Section>

            <Section title="How you sign in">
              <P>
                There are no passwords and no email addresses. You are identified by a Nostr
                public key (an <code>npub</code>). When you sign in, the server sends a
                challenge, your browser signs it with your private key, and the server checks
                the signature.
              </P>
              <P>
                <strong>Your private key is never sent to the server.</strong> If you sign in by
                entering a private key, it is stored in your own browser so you are not asked
                for it again. It stays on your device. If you use a browser extension to sign
                in, the key never leaves the extension.
              </P>
            </Section>

            <Section title="What we collect, and why">
              <P>
                <strong>Account</strong> — your public key, your role, when the account was
                created, and when you last signed in. Needed to operate the service.
              </P>
              <P>
                <strong>Legal aid applications</strong> — if you apply for free legal assistance
                you submit a Certificate of Indigency and an application form containing
                personal, household and financial details. A reviewing lawyer reads these to
                decide the application. This is sensitive personal information and is handled
                only for that purpose.
              </P>
              <P>
                <strong>Lawyer verification</strong> — lawyers submit an affidavit, professional
                identification and a verification photograph, so the organisation can confirm
                they are entitled to practise.
              </P>
              <P>
                <strong>Consultations</strong> — bookings, and the documents you and your lawyer
                draft together during a session.
              </P>
              <P>
                <strong>Support reports</strong> — if you report a problem, the report includes
                technical context about your browser and recent errors, so the fault can be
                found.
              </P>
              <P>
                <strong>Security records</strong> — failed sign-in attempts and administrative
                actions are logged, so misuse of the service can be detected and investigated.
              </P>
            </Section>

            <Section title="Your messages and calls">
              <P>
                {/* CHAT_TRANSPORT / ROOM_CHAT_TRANSPORT both default to "mls" in
                    src/config/api.ts. If either is ever set to "websocket", the first sentence
                    below becomes false and this page must change with it. */}
                <strong>Messages are end-to-end encrypted.</strong> Chat between you and your
                lawyer — both in a consultation and outside one — is encrypted on your device
                and decrypted on theirs. The servers carry the encrypted data and cannot read
                it. Neither the organisation nor anyone operating the service can produce the
                contents of those messages, including if compelled to.
              </P>
              <P>
                <strong>Video and audio are not recorded by the service.</strong> Calls travel
                directly between participants where the network allows; where it does not, they
                are relayed through a server that passes the encrypted stream along without
                being able to read it.
              </P>
              <P>
                <strong>A participant can record a call on their own device.</strong> If someone
                does, everyone else is shown a notice naming what is being captured and may
                leave the call at that point. The resulting file is saved to that person's own
                computer; the service neither receives nor keeps a copy.
              </P>
            </Section>

            <Section title="Information that becomes public">
              <P>
                Lawyers' public profiles — name, biography, practice details — are published to
                public Nostr relays so that they remain the lawyer's own and are not locked
                inside this platform. <strong>This information is public, permanent, and
                outside the organisation's control once published.</strong> Relays operated by
                third parties worldwide may store and redistribute it, and it cannot reliably be
                deleted afterwards.
              </P>
              <P>
                This applies to lawyer profiles only. Clients' details are never published to
                relays.
              </P>
            </Section>

            <Section title="Who else sees your data">
              <P>
                No advertising networks, no analytics providers, no data brokers. Your data is
                not sold, rented or shared for marketing.
              </P>
              <P>
                Documents and images you upload are stored with a cloud storage provider engaged
                by the organisation. Calls that cannot connect directly are relayed through a
                server the organisation operates. Public Nostr relays carry encrypted messages
                and lawyers' public profiles, as described above.
              </P>
              <P>
                The organisation may disclose information where the law requires it. It cannot
                disclose message contents it is unable to read.
              </P>
            </Section>

            <Section title="What is stored in your browser">
              <P>
                <strong>Sign-in cookie</strong> — keeps you signed in for up to 30 days. It
                cannot be read by scripts and is sent only over an encrypted connection. Without
                it you cannot stay signed in.
              </P>
              <P>
                <strong>Your account details and encryption keys</strong> — held on your device
                so your messages can be decrypted and your session restored. These are stored
                unencrypted in your browser's storage: anyone with access to your unlocked
                device, or to your browser profile, can read them. Use a device you control, and
                sign out on a shared one.
              </P>
              <P>
                <strong>Diagnostics (optional)</strong> — call quality statistics and recent
                errors, kept locally so a problem you report can be investigated. You are asked
                about this on your first visit and may decline; declining deletes anything
                already collected.
              </P>
            </Section>

            <Section title="How long it is kept">
              <P>
                Files shared in chat are withdrawn from active storage after 7 days without
                access and permanently erased about 6 months after that. Account records,
                applications and case documents are kept while your account is active and for as
                long as professional and legal obligations require — for legal records this is
                typically years, not months, and is set by the organisation.
              </P>
              <P>
                The full schedule is maintained by the organisation; ask the Data Protection
                Officer named above for the current version.
              </P>
            </Section>

            <Section title="Your rights">
              <P>
                Under the Data Privacy Act you may: be told what is held about you and obtain a
                copy; have inaccurate information corrected; object to processing; have data
                erased or blocked where it is unlawful, unnecessary or withdrawn from consent;
                receive your data in a portable form; and be compensated for damage caused by
                misuse.
              </P>
              <P>
                To exercise any of these, contact the Data Protection Officer above. If you are
                not satisfied, you may complain to the National Privacy Commission
                (<Link href="https://privacy.gov.ph" target="_blank" rel="noopener noreferrer">
                  privacy.gov.ph
                </Link>
                ).
              </P>
              <P>
                Two limits worth stating plainly. Message contents cannot be produced, corrected
                or deleted on request, because they are encrypted and unreadable to the
                organisation — delete them on your own device. Information already published to
                public Nostr relays cannot be recalled.
              </P>
            </Section>

            <Section title="If something goes wrong">
              <P>
                If a breach occurs that is likely to put you at risk, the organisation will
                notify the National Privacy Commission and the people affected within 72 hours
                of becoming aware of it, as the Act requires.
              </P>
            </Section>

            <Section title="Changes to this notice">
              <P>
                Material changes will be announced in the application. This page always reflects
                the version currently in force.
              </P>
            </Section>
          </Stack>
        </Paper>
      </Container>
    </>
  );
}
