// The phone (MIL - Offline /app) "Browse attorneys" list: a sticky search box and sideways pills
// (location, then practice areas) over one column of lawyer cards; tapping a card opens its booking
// sheet. Each card is one row: name, one line of areas and place, a Pro bono pill. It also shows
// the "You're booked" / "Pending review" notice handed back when a booking sheet closes. If lawyers
// seem missing, check the search text, the location, the practice area and the page.
import { useMemo, useState } from 'react';
import { Alert, Box, ButtonBase, InputBase, Stack, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import { InitialsAvatar } from '../../Utils/LawyerPrimitives';
import { PhonePager } from '../../SuperAdmin/hostChrome';
import type { Lawyer } from './LawyerCard';

// Eight one-row cards fit a phone screen; more turns the list into a long scroll.
const PAGE_SIZE = 8;
const SERIF = '"Cormorant Garamond", Georgia, serif';
const MONO = '"DM Mono", ui-monospace, monospace';

interface Props {
  lawyers: Lawyer[];
  areas: string[];
  selectedArea: string | null;
  onSelectArea: (area: string | null) => void;
  onBook: (lawyer: Lawyer) => void;
  notice: string | null;
  onDismissNotice: () => void;
  /** The chosen place, or null when no location filter is set. */
  locationLabel: string | null;
  onOpenLocation: () => void;
  /** The list is sorted by distance from the client. */
  nearYou: boolean;
}

function Pill({ label, on, onClick, icon }: { label: string; on: boolean; onClick: () => void; icon?: React.ReactNode }) {
  return (
    <ButtonBase
      onClick={onClick}
      aria-pressed={on}
      sx={{
        flex: 'none', height: 34, px: 1.75, gap: 0.5, borderRadius: 999, fontSize: 13, border: 1,
        borderColor: on ? 'primary.main' : 'divider',
        bgcolor: on ? 'primary.main' : 'transparent',
        color: on ? 'primary.contrastText' : 'text.secondary',
        fontWeight: on ? 600 : 400,
      }}
    >
      {icon}
      {label}
    </ButtonBase>
  );
}

// "Family Law · Quezon City · 12 yrs practice", from whatever the profile has. One line, not a
// row of tags plus a line: most test profiles fill in nothing, and each card was then mostly empty.
function cardSubtitle(l: Lawyer): string {
  const place = l.label?.municipality || l.label?.region || l.address;
  const years = l.practicingSince ? new Date().getFullYear() - l.practicingSince : 0;
  return [...(l.specialization ?? []), place, years > 0 ? `${years} yrs practice` : null].filter(Boolean).join(' · ');
}

export default function EmbedLawyerList({
  lawyers, areas, selectedArea, onSelectArea, onBook, notice, onDismissNotice, locationLabel, onOpenLocation, nearYou,
}: Props) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? lawyers.filter((l) => l.name.toLowerCase().includes(q)) : lawyers;
  }, [lawyers, query]);
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  // Changing the area replaces `lawyers` and can leave the page past the end.
  const current = Math.min(page, pages - 1);
  const shown = matches.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  return (
    <Box>
      <Box sx={{ position: 'sticky', top: 0, zIndex: 2, bgcolor: 'background.default', px: 2, pt: 1.5, pb: 1.25, borderBottom: 1, borderColor: 'divider', display: 'grid', gap: 1.25 }}>
        <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', height: 46, px: 1.75, border: 1, borderColor: 'divider', borderRadius: '6px', bgcolor: 'background.paper', color: 'text.secondary' }}>
          <SearchIcon fontSize="small" />
          <InputBase
            type="search"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(0); }}
            placeholder="Search name"
            inputProps={{ 'aria-label': 'Search lawyers' }}
            sx={{ flex: 1, color: 'text.primary', fontSize: 15 }}
          />
        </Stack>
        <Stack direction="row" spacing={0.75} sx={{ overflowX: 'auto', mx: -2, px: 2, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
          <Pill
            label={locationLabel ?? 'Location'}
            on={locationLabel !== null}
            onClick={onOpenLocation}
            icon={<PlaceOutlinedIcon sx={{ fontSize: 16 }} />}
          />
          <Pill label="All areas" on={selectedArea === null} onClick={() => onSelectArea(null)} />
          {areas.map((a) => <Pill key={a} label={a} on={selectedArea === a} onClick={() => onSelectArea(a)} />)}
        </Stack>
      </Box>

      <Box sx={{ p: 2, pb: 5, display: 'grid', gap: 1 }}>
        {notice && (
          <Alert
            severity="success"
            onClose={onDismissNotice}
            sx={{ bgcolor: 'brand.surface2', color: 'text.primary', border: 1, borderColor: 'success.main', borderRadius: 2 }}
          >
            {notice}
          </Alert>
        )}
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Typography component="h2" sx={{ fontFamily: SERIF, fontSize: 22, fontWeight: 600 }}>
            {matches.length} {matches.length === 1 ? 'lawyer' : 'lawyers'} available
          </Typography>
          {nearYou && (
            <Typography sx={{ fontFamily: MONO, fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'text.secondary' }}>
              Near you
            </Typography>
          )}
        </Stack>
        {shown.map((l) => {
          const subtitle = cardSubtitle(l);
          return (
            <ButtonBase
              key={l.id}
              onClick={() => onBook(l)}
              aria-label={`Request consult with ${l.name}`}
              sx={{
                display: 'flex', gap: 1.5, alignItems: 'center', width: '100%', minHeight: 64, textAlign: 'left',
                bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 2, px: 1.5, py: 1.25,
                '&:hover': { borderColor: 'text.secondary' },
              }}
            >
              <InitialsAvatar name={l.name} size={40} src={l.image} sx={{ fontWeight: 700, fontSize: 16 }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography component="span" noWrap sx={{ display: 'block', fontFamily: SERIF, fontSize: 18, fontWeight: 600, lineHeight: 1.2 }}>
                  {l.name}
                </Typography>
                {subtitle && (
                  <Typography component="span" variant="body2" color="text.secondary" noWrap sx={{ display: 'block', fontSize: 13 }}>
                    {subtitle}
                  </Typography>
                )}
              </Box>
              {/* The badge is what offers pro bono booking (the calendar gates its pro bono options on it). */}
              {l.hasBadge && (
                <Box component="span" sx={{ flex: 'none', px: 1, py: '3px', borderRadius: 999, backgroundColor: 'color-mix(in srgb, currentColor 16%, transparent)', color: 'success.main', fontFamily: MONO, fontSize: 11, fontWeight: 500, whiteSpace: 'nowrap' }}>
                  Pro bono
                </Box>
              )}
              <ChevronRightIcon sx={{ flex: 'none', fontSize: 20, color: 'text.secondary' }} />
            </ButtonBase>
          );
        })}
        <PhonePager page={current} pageCount={pages} onChange={setPage} />
      </Box>
    </Box>
  );
}
