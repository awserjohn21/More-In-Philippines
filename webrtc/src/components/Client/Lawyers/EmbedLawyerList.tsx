// The phone (MIL - Offline /app) "Browse attorneys" list: a sticky search box and sideways pills
// (location, then practice areas) over one column of lawyer cards; tapping a card opens its booking
// sheet. It also shows the "You're booked" / "Pending review" notice handed back when a booking sheet
// closes. If lawyers seem missing, check the search text, the location, the practice area and the page.
import { useMemo, useState } from 'react';
import { Alert, Box, ButtonBase, InputBase, Stack, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import { InitialsAvatar } from '../../Utils/LawyerPrimitives';
import { PhonePager } from '../../SuperAdmin/hostChrome';
import type { Lawyer } from './LawyerCard';

// Five cards fit a phone screen; more turns the list into a long scroll.
const PAGE_SIZE = 5;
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

// The prototype's "Quezon City · 12 yrs practice", from whatever the profile has.
function cardSubtitle(l: Lawyer): string {
  const place = l.label?.municipality || l.label?.region || l.address;
  const years = l.practicingSince ? new Date().getFullYear() - l.practicingSince : 0;
  return [place, years > 0 ? `${years} yrs practice` : null].filter(Boolean).join(' · ');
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

      <Box sx={{ p: 2, pb: 5, display: 'grid', gap: 1.75 }}>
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
        {shown.map((l) => (
          <ButtonBase
            key={l.id}
            onClick={() => onBook(l)}
            aria-label={`Request consult with ${l.name}`}
            sx={{
              display: 'grid', gap: 1.25, width: '100%', textAlign: 'left', justifyContent: 'stretch',
              bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 2, p: 1.75,
              '&:hover': { borderColor: 'text.secondary' },
            }}
          >
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', minWidth: 0 }}>
              <InitialsAvatar name={l.name} size={46} src={l.image} sx={{ fontWeight: 700, fontSize: 18 }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography component="span" sx={{ display: 'block', fontFamily: SERIF, fontSize: 19, fontWeight: 600, lineHeight: 1.15, overflowWrap: 'anywhere' }}>
                  {l.name}
                </Typography>
                {cardSubtitle(l) && <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>{cardSubtitle(l)}</Typography>}
              </Box>
              {/* The badge is what offers pro bono booking (the calendar gates its pro bono options on it). */}
              {l.hasBadge && (
                <Box component="span" sx={{ ml: 'auto', flex: 'none', alignSelf: 'flex-start', px: 1, py: '3px', borderRadius: 999, border: '1px solid', borderColor: 'currentColor', color: 'success.main', fontFamily: MONO, fontSize: 11, fontWeight: 500, whiteSpace: 'nowrap' }}>
                  Pro bono
                </Box>
              )}
            </Stack>
            {l.specialization && l.specialization.length > 0 && (
              <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 0.625 }}>
                {l.specialization.map((a) => (
                  <Box key={a} component="span" sx={{ fontFamily: MONO, fontSize: 11, px: 1, py: 0.375, borderRadius: '4px', bgcolor: 'brand.surface2', color: 'text.secondary' }}>
                    {a}
                  </Box>
                ))}
              </Stack>
            )}
            <Stack direction="row" sx={{ justifyContent: 'flex-end', alignItems: 'center', pt: 1.25, borderTop: 1, borderColor: 'divider', color: 'primary.main', fontSize: 13, gap: 0.5 }}>
              Request consult <ChevronRightIcon sx={{ fontSize: 16 }} />
            </Stack>
          </ButtonBase>
        ))}
        <PhonePager page={current} pageCount={pages} onChange={setPage} />
      </Box>
    </Box>
  );
}
