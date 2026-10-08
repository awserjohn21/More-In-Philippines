// The "Status" link in the site footer: a small dot showing whether MoreInLaw Online is
// working right now (green all good, amber degraded, red outage, grey unknown) that opens the
// /status page. When users say "the footer status dot is always grey" GET /api/status is failing.

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button } from '@mui/material';
import { API_URL } from '../../config/api';
import { overallHeadline, type OverallState } from './statusModel';

const DOT: Record<OverallState, string> = {
  operational: '#3BA55C',
  degraded: '#E3A008',
  partial_outage: '#E3A008',
  major_outage: '#D9534F',
  unknown: '#9AA0A6',
};

export default function StatusLink({ color }: { color: string }) {
  const navigate = useNavigate();
  const [overall, setOverall] = useState<OverallState>('unknown');

  // One read per page view; the status page itself is where it refreshes.
  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/api/status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d?.overall) setOverall(d.overall as OverallState);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <Button
      onClick={() => navigate('/status')}
      title={overallHeadline(overall, [])}
      sx={{ color, textTransform: 'none', p: 0, minWidth: 0, gap: 1 }}
    >
      <Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: DOT[overall] }} />
      Status
    </Button>
  );
}
