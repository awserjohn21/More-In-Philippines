import { useState } from 'react';
import { useIsEmbedded } from '../../hooks/useAppNavigate';
import { Avatar as MuiAvatar, Box, Card, Typography, type SxProps, type Theme } from '@mui/material';

/** First letters of up to the first two words, uppercased. */
export function getInitials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

/**
 * Serif initials on an accent-filled disc — the Lawyer View brief's `Avatar`
 * primitive. No per-attorney `area` field exists (see the brief's own §0
 * data rule), so `accentColor` defaults to the app's single global accent
 * rather than inventing a color per person.
 */
export function InitialsAvatar({
  name,
  size = 44,
  accentColor,
  src,
  sx,
}: {
  name: string;
  size?: number;
  accentColor?: string;
  src?: string;
  sx?: SxProps<Theme>;
}) {
  return (
    <MuiAvatar
      src={src || undefined}
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        bgcolor: accentColor || 'primary.main',
        color: 'primary.contrastText',
        fontFamily: '"Cormorant Garamond", Georgia, serif',
        fontSize: size * 0.34,
        fontWeight: 500,
        letterSpacing: '0.03em',
        ...sx,
      }}
    >
      {getInitials(name)}
    </MuiAvatar>
  );
}

export type LawyerStatus = 'ready' | 'upcoming' | 'completed';

const STATUS_CONFIG: Record<LawyerStatus, { label: string; color: 'primary' | 'success' | null; pulse: boolean }> = {
  ready: { label: 'Ready to join', color: 'primary', pulse: true },
  upcoming: { label: 'Upcoming', color: 'success', pulse: false },
  completed: { label: 'Completed', color: null, pulse: false },
};

/**
 * The ready/upcoming/completed pill-with-dot pattern from the brief's
 * ConsultationCard/AgendaCard spec. Client View's ConsultationCard has an
 * inline equivalent (Client/Home.tsx's STATUS_META) — deliberately left
 * as-is there rather than retrofitted, per the plan doc's consolidation
 * notes (that file has tests asserting its current markup).
 */
export function StatusChip({ status }: { status: LawyerStatus }) {
  const { label, color, pulse } = STATUS_CONFIG[status];
  return (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        px: 1.25,
        py: 0.25,
        borderRadius: 999,
        fontSize: '0.66rem',
        fontWeight: 600,
        letterSpacing: '0.05em',
        whiteSpace: 'nowrap',
        ...(color
          ? { bgcolor: `${color}.light`, color: `${color}.dark` }
          : { bgcolor: 'action.hover', color: 'text.secondary' }),
      }}
    >
      {pulse && (
        <Box
          sx={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            bgcolor: 'primary.main',
            '@keyframes lawyerStatusPulse': {
              '0%': { opacity: 1 },
              '50%': { opacity: 0.3 },
              '100%': { opacity: 1 },
            },
            animation: 'lawyerStatusPulse 1.4s ease-in-out infinite',
          }}
        />
      )}
      {label}
    </Box>
  );
}

/**
 * Shared card frame for the brief's accent-bordered cards (Agenda/
 * Consultation/Client cards use a 4px top bar; Request/UpNext use a 4px
 * left border; Counsel uses a 3px top border) — one component instead of
 * re-deriving the same border+hover logic per card type.
 */
export function AccentCard({
  accentColor,
  accentPosition = 'top',
  thickness = 4,
  hoverLift = false,
  onClick,
  children,
  sx,
}: {
  accentColor?: string;
  accentPosition?: 'top' | 'left';
  thickness?: number;
  hoverLift?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  sx?: SxProps<Theme>;
}) {
  const accent = accentColor || 'primary.main';
  return (
    <Card
      onClick={onClick}
      className="accent-edge"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        ...(onClick && { cursor: 'pointer' }),
        ...(accentPosition === 'top'
          ? { borderTop: `${thickness}px solid`, borderTopColor: accent }
          : { borderLeft: `${thickness}px solid`, borderLeftColor: accent }),
        ...(hoverLift && {
          transition: 'transform 200ms ease, box-shadow 200ms ease, border-color 200ms ease',
          '&:hover': {
            transform: 'translateY(-3px)',
            boxShadow: (theme) => theme.shadows[8],
          },
        }),
        ...sx,
      }}
    >
      {children}
    </Card>
  );
}

/**
 * The Gain tab's "discreet payment log" toggle pattern (collapsed by
 * default, caret rotates, no aggregate shown) — built now since it's
 * tab-agnostic, even though its first real use (Gain) is a later phase.
 */
export function CollapsibleSection({
  label,
  description,
  countLabel,
  children,
}: {
  label: string;
  description?: string;
  countLabel: string;
  children: React.ReactNode;
}) {
  const embedded = useIsEmbedded();
  const [open, setOpen] = useState(false);
  return (
    <Box>
      <Box
        component="button"
        onClick={() => setOpen((v) => !v)}
        sx={{
          all: 'unset',
          cursor: 'pointer',
          width: '100%',
          display: 'flex',
          justifyContent: 'space-between',
          // On the heading's line: centred against a wrapped description it floated between the two.
          alignItems: 'flex-start',
          py: 1,
        }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {/* Inside the app: the phone app's plain grey heading, not spaced capitals. */}
          <Typography variant="caption" sx={embedded ? { fontSize: 13, color: 'text.secondary', fontWeight: 600 } : { textTransform: 'uppercase', letterSpacing: '0.14em', color: 'text.secondary', fontWeight: 600 }}>
            {label}
          </Typography>
          {description && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {description}
            </Typography>
          )}
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
          <Typography variant="caption" color="text.secondary">
            {open ? 'Hide' : countLabel}
          </Typography>
          <Box sx={{ display: 'inline-block', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 200ms ease', fontSize: '0.7rem' }}>
            ▾
          </Box>
        </Box>
      </Box>
      {open && <Box sx={{ mt: 2 }}>{children}</Box>}
    </Box>
  );
}
