import { useEffect, useState } from 'react';
import { Box, Container, Typography, Chip, CircularProgress, Alert, Skeleton } from '@mui/material';
import BoltIcon from '@mui/icons-material/Bolt';
import api from '../../Utils/apiClient';
import { convertToHex, fetchMetadata } from '../../Utils/NostrUtilsGlobal';
import { PAYWALL_SERVER_URL } from '../../../config/api';
import LawyerTopBar from '../LawyerTopBar';
import { CollapsibleSection } from '../../Utils/LawyerPrimitives';
import MonthlyProBonoCodeManager from '../../ProfileSettings/components/ProBonoCodeManager';

interface OnchainPayment {
  payment_id: number;
  address: string;
  amount_received_sats: number;
  platform_fee_sats: number;
  lawyer_amount_sats: number;
  paid: boolean;
  txid: string | null;
  forward_txid: string | null;
  status: 'forwarded' | 'paid' | 'confirming' | 'expired' | 'waiting';
  expired: boolean;
  expires_at: string;
}

const STATUS_COLOR: Record<OnchainPayment['status'], 'success' | 'info' | 'warning' | 'default'> = {
  forwarded: 'success',
  paid: 'info',
  confirming: 'warning',
  expired: 'default',
  waiting: 'default',
};

/**
 * Gain tab — pro-bono quota/generator, wallet pointer, and a discreet payment
 * log. Per the Lawyer View brief's non-negotiable rule: no total-earnings
 * figure anywhere, ever — this page never sums `lawyer_amount_sats`.
 *
 * The pro-bono generator reuses the real, already backend-wired
 * `MonthlyProBonoCodeManager` (also embedded in Profile settings) rather than
 * building a second, fake local-state-only version — the design brief assumed
 * no real implementation existed yet, but one already does.
 *
 * The wallet pointer reads the lawyer's own real Nostr kind-0 `lud16` field
 * (same source every other profile fetch in this app already uses) — no new
 * backend endpoint exists for a lawyer to *set* payout details from the app
 * yet (confirmed against src-rust/paywall), so this is read-only.
 *
 * The payment log is real data from `GET /user-onchain-payments` (paywall
 * server), capped server-side at the 5 most recent — no fabricated rows, no
 * Lightning-invoice history (no list endpoint exists for that yet).
 */
export default function GainPage() {
  const [lawyerId, setLawyerId] = useState<number | null>(null);
  const [lud16, setLud16] = useState('');
  const [profileLoading, setProfileLoading] = useState(true);

  const [payments, setPayments] = useState<OnchainPayment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data } = await api.get('/db_api/user');
        const user = data.user;
        if (!mounted) return;
        setLawyerId(user.id);
        const pubkey = convertToHex(user.npub);
        const meta = await fetchMetadata(pubkey as string).catch(() => null) as { lud16?: string } | null;
        if (mounted) setLud16(meta?.lud16 || '');
      } catch (err) {
        console.warn('Could not load lawyer profile for Gain tab', err);
      } finally {
        if (mounted) setProfileLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (lawyerId === null) return;
    let mounted = true;
    (async () => {
      setPaymentsLoading(true);
      setPaymentsError(null);
      try {
        const res = await fetch(`${PAYWALL_SERVER_URL}/user-onchain-payments?lawyer_id=${lawyerId}`);
        if (!res.ok) throw new Error('Failed to load payment history');
        const rows: OnchainPayment[] = await res.json();
        if (mounted) setPayments(rows);
      } catch (err) {
        if (mounted) setPaymentsError(err instanceof Error ? err.message : 'Failed to load payment history');
      } finally {
        if (mounted) setPaymentsLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [lawyerId]);

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
      <LawyerTopBar activeTab="gain" />
      <Box sx={{ flex: 1, overflowY: 'auto' }}>
        <Container maxWidth={false} sx={{ maxWidth: 1100, py: { xs: 3, md: 4 } }}>
          <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.18em' }}>
            Payout &amp; Pro Bono
          </Typography>
          <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '2.3rem', mt: 0.5, mb: 3 }}>
            Gain
          </Typography>

          {/* Pro-bono quota + generator — real, reused from Profile settings */}
          <Box sx={{ mb: 4 }}>
            <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
              Pro Bono
            </Typography>
            {profileLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
                <CircularProgress size={24} />
              </Box>
            ) : lawyerId !== null ? (
              <MonthlyProBonoCodeManager lawyerId={lawyerId} />
            ) : (
              <Alert severity="warning">Could not load your lawyer profile.</Alert>
            )}
          </Box>

          {/* Wallet pointer strip — real lud16 from the lawyer's own Nostr
              profile, read-only (no self-serve payout-editing endpoint exists
              yet). */}
          <Box sx={{ mb: 4 }}>
            <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
              Payout Destination
            </Typography>
            <Box
              sx={{
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: 2,
                p: 2,
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
              }}
            >
              <BoltIcon sx={{ color: lud16 ? 'warning.main' : 'text.disabled', flexShrink: 0 }} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="body2" sx={{ fontFamily: lud16 ? 'monospace' : 'inherit', wordBreak: 'break-all' }}>
                  {profileLoading ? 'Loading…' : lud16 || 'No Lightning address set on your profile yet.'}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Set from your Nostr profile — edit it from Profile settings.
                </Typography>
              </Box>
            </Box>
          </Box>

          {/* Discreet payment log — collapsed by default, no aggregate/total
              ever rendered, per the brief's non-negotiable rule. */}
          <CollapsibleSection
            label="Payment Log"
            description="Your 5 most recent on-chain payments."
            countLabel={paymentsLoading ? '…' : `${payments.length} payment${payments.length === 1 ? '' : 's'}`}
          >
            {paymentsLoading ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {[0, 1].map((i) => <Skeleton key={i} variant="rectangular" height={46} sx={{ borderRadius: 1 }} />)}
              </Box>
            ) : paymentsError ? (
              <Alert severity="error">{paymentsError}</Alert>
            ) : payments.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                No payments yet.
              </Typography>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {payments.map((p) => (
                  <Box
                    key={p.payment_id}
                    sx={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 1.25,
                      p: '10px 12px',
                      border: '1px solid',
                      borderColor: 'divider',
                      borderRadius: 1,
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexShrink: 0 }}>
                      <Chip label={p.status} size="small" color={STATUS_COLOR[p.status]} sx={{ flexShrink: 0, textTransform: 'capitalize' }} />
                      <Typography variant="body2" sx={{ fontWeight: 600, flexShrink: 0 }}>
                        {p.lawyer_amount_sats.toLocaleString()} sats
                      </Typography>
                    </Box>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      noWrap
                      sx={{ flex: 1, minWidth: 120, fontFamily: 'monospace' }}
                    >
                      {p.forward_txid || p.txid || '—'}
                    </Typography>
                  </Box>
                ))}
              </Box>
            )}
          </CollapsibleSection>
        </Container>
      </Box>
    </Box>
  );
}
