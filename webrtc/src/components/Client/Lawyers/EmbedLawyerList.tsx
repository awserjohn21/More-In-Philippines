// The phone (MIL - Offline /app) "Browse attorneys" list: a sticky search box and sideways
// practice-area pills over one column of lawyer cards, each with a "Request consult" row. It also
// shows the "You're booked" / "Pending review" toast handed back when a booking sheet closes. If
// lawyers seem missing, check the search text and the selected practice area.
import { useMemo, useState } from 'react';
import { Alert, Box, ButtonBase, Chip, InputBase, Stack, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { InitialsAvatar } from '../../Utils/LawyerPrimitives';
import type { Lawyer } from './LawyerCard';

interface Props {
  lawyers: Lawyer[];
  areas: string[];
  selectedArea: string | null;
  onSelectArea: (area: string | null) => void;
  onBook: (lawyer: Lawyer) => void;
  notice: string | null;
  onDismissNotice: () => void;
}

function Pill({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <ButtonBase
      onClick={onClick}
      aria-pressed={on}
      sx={{
        flex: 'none', height: 34, px: 1.75, borderRadius: 999, fontSize: 13, border: 1,
        borderColor: on ? 'text.primary' : 'divider',
        bgcolor: on ? 'text.primary' : 'transparent',
        color: on ? 'background.default' : 'text.secondary',
        fontWeight: on ? 600 : 400,
      }}
    >
      {label}
    </ButtonBase>
  );
}

export default function EmbedLawyerList({ lawyers, areas, selectedArea, onSelectArea, onBook, notice, onDismissNotice }: Props) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? lawyers.filter((l) => l.name.toLowerCase().includes(q)) : lawyers;
  }, [lawyers, query]);

  return (
    <Box>
      <Box sx={{ position: 'sticky', top: 0, zIndex: 2, bgcolor: 'background.default', px: 2, pt: 1.5, pb: 1.25, borderBottom: 1, borderColor: 'divider', display: 'grid', gap: 1.25 }}>
        <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', height: 46, px: 1.75, border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', color: 'text.secondary' }}>
          <SearchIcon fontSize="small" />
          <InputBase
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name"
            inputProps={{ 'aria-label': 'Search lawyers' }}
            sx={{ flex: 1, color: 'text.primary' }}
          />
        </Stack>
        <Stack direction="row" spacing={0.75} sx={{ overflowX: 'auto', mx: -2, px: 2, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
          <Pill label="All areas" on={selectedArea === null} onClick={() => onSelectArea(null)} />
          {areas.map((a) => <Pill key={a} label={a} on={selectedArea === a} onClick={() => onSelectArea(a)} />)}
        </Stack>
      </Box>

      <Box sx={{ p: 2, display: 'grid', gap: 1.75 }}>
        {notice && <Alert severity="success" onClose={onDismissNotice}>{notice}</Alert>}
        <Typography component="h2" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 22, fontWeight: 600 }}>
          {shown.length} {shown.length === 1 ? 'lawyer' : 'lawyers'} available
        </Typography>
        {shown.map((l) => (
          <Box key={l.id} sx={{ bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 1, p: 1.75, display: 'grid', gap: 1.25 }}>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <InitialsAvatar name={l.name} size={46} src={l.image} />
              <Box sx={{ minWidth: 0 }}>
                <Typography component="h3" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 19, fontWeight: 600, lineHeight: 1.15 }}>{l.name}</Typography>
                {l.address && <Typography variant="body2" color="text.secondary">{l.address}</Typography>}
              </Box>
            </Stack>
            {l.specialization && l.specialization.length > 0 && (
              <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 0.625 }}>
                {l.specialization.map((a) => <Chip key={a} label={a} size="small" sx={{ borderRadius: 0.5 }} />)}
              </Stack>
            )}
            <ButtonBase
              onClick={() => onBook(l)}
              aria-label={`Request consult with ${l.name}`}
              sx={{ justifyContent: 'space-between', minHeight: 44, pt: 1.25, borderTop: 1, borderColor: 'divider', fontSize: 14, fontWeight: 600 }}
            >
              Request consult <ChevronRightIcon fontSize="small" />
            </ButtonBase>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
