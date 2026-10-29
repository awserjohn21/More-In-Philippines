// Public service status page at /status: an overall banner, then each part of the service
// (sign-in and API, video consultations, chat attachments, Nostr relays), each with a line on what it covers, with its current
// state and a 90-day bar of daily uptime, then recent incidents. Open without signing in, so it
// still loads when sign-in is what is broken. When the user reports "the status page is blank",
// "says status unknown" or "every bar is grey", the backend's monitor has not recorded samples
// yet or GET /api/status failed; the page then shows "Could not load service status".

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  Container,
  Divider,
  Paper,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { alpha, useTheme, type Theme } from '@mui/material/styles';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import HelpOutlinedIcon from '@mui/icons-material/HelpOutlined';
import { API_URL } from '../../config/api';
import { useBrandingState } from '../States/BrandingState';
import { topBarBackground } from '../Landing/landingHero';
import {
  classifyDay,
  dayTooltip,
  overallHeadline,
  uptimeOf,
  STATE_LABEL,
  type ComponentState,
  type ComponentStatus,
  type DayState,
  type Incident,
  type OverallState,
  type StatusResponse, COMPONENT_DESCRIPTION } from './statusModel';

const POLL_MS = 60_000;

// A dry aside appended to the banner's caption, so the banner keeps its size.
const OVERALL_QUIP: Partial<Record<OverallState, string>> = {
  operational: 'All systems sustained.',
  partial_outage: "Court is in recess. We're on it.",
  major_outage: "Court is in recess. We're on it.",
};

function stateColor(theme: Theme, state: ComponentState | DayState): string {
  switch (state) {
    case 'up':
      return theme.palette.success.main;
    case 'degraded':
      return theme.palette.warning.main;
    case 'down':
      return theme.palette.error.main;
    default:
      return theme.palette.action.disabled;
  }
}

function StateIcon({ state }: { state: ComponentState }) {
  const sx = { fontSize: 20 };
  if (state === 'up') return <CheckCircleIcon color="success" sx={sx} />;
  if (state === 'degraded') return <WarningAmberIcon color="warning" sx={sx} />;
  if (state === 'down') return <ErrorIcon color="error" sx={sx} />;
  return <HelpOutlinedIcon color="disabled" sx={sx} />;
}

function UptimeBar({ component, days }: { component: ComponentStatus; days: number }) {
  const theme = useTheme();
  const shown = component.days.slice(-days);
  // From the days shown rather than the server's 90-day figure, which a 30-day phone bar would misstate.
  const uptime = uptimeOf(shown);
  return (
    <Box>
      <Box
        role="img"
        aria-label={`${component.name}: daily uptime for the last ${days} days`}
        sx={{ display: 'flex', gap: '2px', height: 34, mt: 1 }}
      >
        {shown.map((day) => (
          <Tooltip key={day.date} title={dayTooltip(day)} arrow enterTouchDelay={0}>
            <Box
              sx={{
                flex: 1,
                minWidth: 2,
                borderRadius: '2px',
                bgcolor: stateColor(theme, classifyDay(day)),
                transition: 'opacity 120ms',
                '&:hover': { opacity: 0.7 },
              }}
            />
          </Tooltip>
        ))}
      </Box>
      <Stack
        direction="row"
        sx={{ mt: 0.75, color: 'text.secondary', justifyContent: 'space-between', alignItems: 'center' }}
      >
        <Typography variant="caption">{days} days ago</Typography>
        <Box sx={{ flex: 1, mx: 1.5, borderTop: 1, borderColor: 'divider' }} />
        <Typography variant="caption">
          {uptime === null ? 'No data yet' : `${uptime.toFixed(2)}% uptime`}
        </Typography>
        <Box sx={{ flex: 1, mx: 1.5, borderTop: 1, borderColor: 'divider' }} />
        <Typography variant="caption">Today</Typography>
      </Stack>
    </Box>
  );
}

function ComponentRow({ component, days }: { component: ComponentStatus; days: number }) {
  const theme = useTheme();
  return (
    <Box sx={{ px: { xs: 2, sm: 3 }, py: 2.5 }}>
      <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          {component.name}
        </Typography>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
          <StateIcon state={component.status} />
          <Typography variant="body2" sx={{ color: stateColor(theme, component.status), fontWeight: 600 }}>
            {STATE_LABEL[component.status]}
          </Typography>
        </Stack>
      </Stack>
      {COMPONENT_DESCRIPTION[component.key] && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
          {COMPONENT_DESCRIPTION[component.key]}
        </Typography>
      )}
      {component.status !== 'up' && component.detail && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {component.detail}
        </Typography>
      )}
      <UptimeBar component={component} days={days} />
    </Box>
  );
}

const IMPACT_COLOR: Record<Incident['impact'], 'info' | 'warning' | 'error'> = {
  maintenance: 'info',
  minor: 'warning',
  major: 'error',
  critical: 'error',
};

function IncidentItem({ incident }: { incident: Incident }) {
  const started = new Date(incident.startedAt).toLocaleString();
  const resolved = incident.resolvedAt ? new Date(incident.resolvedAt).toLocaleString() : null;
  return (
    <Box sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600, mr: 1 }}>
          {incident.title}
        </Typography>
        <Chip size="small" color={IMPACT_COLOR[incident.impact]} label={incident.impact} variant="outlined" />
        <Chip
          size="small"
          color={incident.state === 'resolved' ? 'success' : 'default'}
          label={incident.state}
        />
      </Stack>
      {incident.body && (
        <Typography variant="body2" sx={{ mt: 0.75, whiteSpace: 'pre-line' }}>
          {incident.body}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
        Started {started}
        {resolved ? ` · Resolved ${resolved}` : ''}
      </Typography>
    </Box>
  );
}

/** The `/status` route. Polls GET /api/status once a minute, the rate the backend probes at. */
export default function StatusPage() {
  const theme = useTheme();
  const productName = useBrandingState((s) => s.branding.product_name?.trim()) || 'MoreInLaw Online';
  // Read from the store only, so the page still renders when the backend (and branding) is down.
  const bannerImage = useBrandingState((s) => s.branding.banner_image_data_url);
  // Thirty ticks on a phone, as the reference pages do: ninety would be under 4px each.
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const days = narrow ? 30 : 90;

  const [data, setData] = useState<StatusResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/status`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as StatusResponse);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const affected = data?.components.filter((c) => c.status === 'down' || c.status === 'degraded') ?? [];
  const bannerState: ComponentState =
    data?.overall === 'operational'
      ? 'up'
      : data?.overall === 'degraded'
        ? 'degraded'
        : data?.overall === 'unknown'
          ? 'unknown'
          : 'down';
  const bannerColor = stateColor(theme, bannerState);

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <Box
        component="header"
        data-testid="status-header"
        sx={{
          py: { xs: 3, sm: 4 },
          ...(bannerImage && { background: topBarBackground(theme, bannerImage), color: theme.palette.brand.onDark }),
        }}
      >
        <Container maxWidth="md" sx={{ px: { xs: 2, sm: 3 } }}>
          <Typography variant="overline" color={bannerImage ? 'inherit' : 'text.secondary'}>
            {productName}
          </Typography>
          <Typography variant="h3" component="h1" sx={{ color: bannerImage ? 'inherit' : undefined }}>
            Service status
          </Typography>
        </Container>
      </Box>
      <Container maxWidth="md" sx={{ px: { xs: 2, sm: 3 }, py: { xs: 3, sm: 4 } }}>
        {failed && !data && (
          <Alert severity="error" sx={{ mb: 3 }}>
            Could not load service status. Try again in a minute.
          </Alert>
        )}

        {!data && !failed && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
            <CircularProgress />
          </Box>
        )}

        {data && (
          <>
            <Paper
              elevation={0}
              sx={{
                p: { xs: 2, sm: 2.5 },
                mb: 4,
                bgcolor: alpha(bannerColor, 0.12),
                border: 1,
                borderColor: alpha(bannerColor, 0.5),
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
              }}
            >
              <StateIcon state={bannerState} />
              <Box>
                <Typography variant="h6" component="p" sx={{ lineHeight: 1.2 }}>
                  {overallHeadline(data.overall, affected.map((c) => c.name))}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Checked every minute. Updated {new Date(data.generatedAt).toLocaleTimeString()}
                  {failed ? ' (last refresh failed)' : ''}
                  {OVERALL_QUIP[data.overall] ? ` ${OVERALL_QUIP[data.overall]}` : ''}
                </Typography>
              </Box>
            </Paper>

            <Typography variant="overline" color="text.secondary">
              Uptime over the past {days} days
            </Typography>
            <Paper variant="outlined" sx={{ mb: 4 }}>
              {data.components.map((c, i) => (
                <Box key={c.key}>
                  {i > 0 && <Divider />}
                  <ComponentRow component={c} days={days} />
                </Box>
              ))}
            </Paper>

            <Typography variant="overline" color="text.secondary">
              Recent incidents
            </Typography>
            <Paper variant="outlined">
              {data.incidents.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
                  No incidents reported in the last 90 days.
                </Typography>
              ) : (
                data.incidents.map((incident, i) => (
                  <Box key={incident.id}>
                    {i > 0 && <Divider />}
                    <IncidentItem incident={incident} />
                  </Box>
                ))
              )}
            </Paper>
          </>
        )}
      </Container>
    </Box>
  );
}
