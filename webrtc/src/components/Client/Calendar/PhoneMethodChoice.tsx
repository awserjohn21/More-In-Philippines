// The phone (MIL - Offline /app) "how do you want to book" step of a consultation: radio cards for
// "I have a pro bono code", "Request pro bono" and "Pay for this consult", with the main button
// pinned to the bottom. Pay is greyed out with "Payments are off on this server." while payments
// are withheld, and with "This lawyer hasn't set up Bitcoin payments yet." for a lawyer with no
// way to be paid. Users report "I can't pay" or "the Continue button is disabled" when nothing is
// picked yet or payments are off.
import { Alert, Box, Button, ButtonBase, Typography } from '@mui/material';
import { PAYMENTS_ENABLED, NO_BOOKING_ROUTE_BODY } from './paymentsGate';
import { PinnedFooter } from './paymentScreenParts';

export type PhoneMethod = 'code' | 'request' | 'pay';

interface Props {
  lawyerBadged: boolean;
  canUseCode: boolean;
  /** The lawyer has set up no Bitcoin route, so paying would lead nowhere. */
  payUnavailable?: boolean;
  method: PhoneMethod | null;
  onMethod: (m: PhoneMethod) => void;
  onContinue: () => void;
}

function Option({ on, disabled, title, hint, onClick }: { on: boolean; disabled?: boolean; title: string; hint: string; onClick: () => void }) {
  return (
    <ButtonBase
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      sx={{
        display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-start', gap: 1.5, textAlign: 'left', p: 1.75, borderRadius: 1, border: 1, width: '100%',
        borderColor: on ? 'primary.main' : 'divider', bgcolor: 'background.paper', opacity: disabled ? 0.55 : 1,
      }}
    >
      <Box sx={{ width: 20, height: 20, mt: '2px', flex: 'none', borderRadius: '50%', border: 2, borderColor: on ? 'primary.main' : 'text.secondary', display: 'grid', placeItems: 'center' }}>
        {on && <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: 'primary.main' }} />}
      </Box>
      <Box>
        <Typography sx={{ fontWeight: 600, fontSize: 15 }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary">{hint}</Typography>
      </Box>
    </ButtonBase>
  );
}

export default function PhoneMethodChoice({ lawyerBadged, canUseCode, payUnavailable = false, method, onMethod, onContinue }: Props) {
  const payOpen = PAYMENTS_ENABLED && !payUnavailable;
  return (
    <Box>
      <Typography sx={{ fontFamily: '"DM Mono", monospace', fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'text.secondary', mb: 1 }}>
        How this consult is covered
      </Typography>
      <Box role="radiogroup" aria-label="Booking method" sx={{ display: 'grid', gap: 1 }}>
        {lawyerBadged && (
          <>
            <Option
              on={method === 'code'}
              disabled={!canUseCode}
              title="I have a pro bono code"
              hint={canUseCode ? 'A free consultation with a code from the lawyer.' : 'Log in to use a pro bono code.'}
              onClick={() => onMethod('code')}
            />
            <Option
              on={method === 'request'}
              title="Request pro bono"
              hint="Send the lawyer your certificate for screening."
              onClick={() => onMethod('request')}
            />
          </>
        )}
        <Option
          on={method === 'pay' && payOpen}
          disabled={!payOpen}
          title="Pay for this consult"
          hint={!PAYMENTS_ENABLED ? 'Payments are off on this server.'
            : payUnavailable ? "This lawyer hasn't set up Bitcoin payments yet." : 'Pay in Bitcoin.'}
          onClick={() => onMethod('pay')}
        />
      </Box>
      {!PAYMENTS_ENABLED && !lawyerBadged && <Alert severity="info" sx={{ mt: 1.5 }}>{NO_BOOKING_ROUTE_BODY}</Alert>}
      <PinnedFooter bg="background.default">
        <Button variant="contained" fullWidth size="large" disabled={!method || (method === 'pay' && !payOpen)} onClick={onContinue} sx={{ minHeight: 48, textTransform: 'none' }}>
          {method ? 'Continue' : 'Choose how to book'}
        </Button>
      </PinnedFooter>
    </Box>
  );
}
