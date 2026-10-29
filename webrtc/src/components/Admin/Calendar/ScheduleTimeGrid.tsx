// The hour grid on the lawyer's Schedule tab, for one week or one day: each consultation,
// booking to verify, unavailable block and personal note drawn at its time and as tall as it
// lasts, holidays and all-day blocks in a row above the hours, and a red line at the current
// time. Clicking a block shows it in the side panel; the lawyer's own blocks can be dragged
// to another day. When a block is missing, sits at the wrong hour, covers another one, or
// will not drag, look here and in scheduleWeek.ts.

import { useRef, useState } from 'react';
import { Box } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import type { CalendarEvent } from './NostrCalendar';
import type { PublicHoliday } from '../../Calendar/holidays';
import {
  KIND_LABEL,
  clockLabel,
  dayKey,
  eventKey,
  eventsForDay,
  holidayOn,
  hourLabel,
  layoutDay,
  sameDay,
  timeRange,
  visibleHours,
  weekdayShort,
  type ScheduleKind,
} from './scheduleWeek';
import { MONO_FONT, SERIF_FONT, kindLook, stripes } from './scheduleLook';

const GUTTER = 58;

interface Props {
  days: Date[];
  events: CalendarEvent[];
  holidays: PublicHoliday[];
  kindFor: (e: CalendarEvent) => ScheduleKind;
  titleFor: (e: CalendarEvent) => string;
  /** A client known only by their npub reads better in the mono face. */
  monoTitle: (e: CalendarEvent) => boolean;
  selectedKey: string | null;
  onSelect: (e: CalendarEvent) => void;
  canDrag: (e: CalendarEvent) => boolean;
  onMove?: (e: CalendarEvent, day: Date) => void;
  showDayHeader: boolean;
  hourPx: number;
  now: Date;
  /** Set on a phone week so the seven columns scroll sideways instead of squeezing. */
  minColumnWidth?: number;
}

export default function ScheduleTimeGrid({
  days,
  events,
  holidays,
  kindFor,
  titleFor,
  monoTitle,
  selectedKey,
  onSelect,
  canDrag,
  onMove,
  showDayHeader,
  hourPx,
  now,
  minColumnWidth = 0,
}: Props) {
  const theme = useTheme();
  const dragged = useRef<CalendarEvent | null>(null);
  const [dropDay, setDropDay] = useState<string | null>(null);

  const columns = days.map((day) => ({ day, key: dayKey(day), holiday: holidayOn(day, holidays), ...eventsForDay(events, day) }));
  const { start, end } = visibleHours(columns.flatMap((c) => c.timed));
  const hours = Array.from({ length: end - start }, (_, i) => start + i);
  const gridCols = `${GUTTER}px repeat(${days.length}, minmax(${minColumnWidth}px, 1fr))`;
  const line = theme.palette.divider;
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  const nowTop = nowMinute >= start * 60 && nowMinute <= end * 60 ? ((nowMinute - start * 60) * hourPx) / 60 : null;

  const dragProps = (e: CalendarEvent) => {
    if (!onMove || !canDrag(e)) return {};
    return {
      draggable: true,
      onDragStart: (ev: React.DragEvent) => {
        dragged.current = e;
        ev.dataTransfer.effectAllowed = 'move';
      },
      onDragEnd: () => {
        dragged.current = null;
        setDropDay(null);
      },
    };
  };

  const selectedRing = (on: boolean) => ({
    outline: on ? `2px solid ${theme.palette.text.primary}` : 'none',
    outlineOffset: '2px',
    '&:focus-visible': { outline: `2px solid ${theme.palette.text.primary}` },
  });

  return (
    <Box sx={{ overflowX: minColumnWidth ? 'auto' : 'visible', mx: minColumnWidth ? -1.5 : 0, px: minColumnWidth ? 1.5 : 0 }}>
      <Box sx={{ minWidth: minColumnWidth ? GUTTER + days.length * minColumnWidth : 0 }}>
        {showDayHeader && (
          <Box sx={{ display: 'grid', gridTemplateColumns: gridCols, pb: 1 }}>
            <Box />
            {columns.map(({ day, key }) => {
              const today = sameDay(day, now);
              return (
                <Box key={key} sx={{ display: 'grid', justifyItems: 'center', gap: 0.5 }}>
                  <Box component="span" sx={{ fontFamily: MONO_FONT, fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: today ? 'text.primary' : 'text.secondary' }}>
                    {weekdayShort(day)}
                  </Box>
                  <Box
                    component="span"
                    sx={{
                      width: 36, height: 36, borderRadius: '6px', display: 'grid', placeItems: 'center',
                      fontFamily: SERIF_FONT, fontSize: 22, fontWeight: 600, lineHeight: 1,
                      bgcolor: today ? 'primary.main' : 'transparent', color: today ? 'primary.contrastText' : 'text.primary',
                    }}
                  >
                    {day.getDate()}
                  </Box>
                </Box>
              );
            })}
          </Box>
        )}

        <Box sx={{ display: 'grid', gridTemplateColumns: gridCols, borderTop: `1px solid ${line}`, borderBottom: `1px solid ${line}` }}>
          <Box sx={{ pt: 1.25, pr: 1, textAlign: 'right', fontFamily: MONO_FONT, fontSize: 10, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' }}>
            All day
          </Box>
          {columns.map(({ key, holiday, allDay }) => (
            <Box key={key} sx={{ minWidth: 0, minHeight: 40, p: '5px 3px', boxSizing: 'border-box', borderLeft: `1px solid ${line}`, display: 'grid', gap: '3px', alignContent: 'start' }}>
              {holiday && (
                <Box
                  component="span"
                  title={holiday.localName}
                  sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0, fontFamily: MONO_FONT, fontSize: 11, px: 0.875, py: 0.5, borderRadius: '4px', bgcolor: 'brand.surface2', color: 'text.secondary' }}
                >
                  <FlagOutlinedIcon sx={{ fontSize: 12, flex: 'none' }} />
                  <Box component="span" sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{holiday.localName}</Box>
                </Box>
              )}
              {allDay.map((e) => {
                const kind = kindFor(e);
                const look = kindLook(theme, kind);
                const title = titleFor(e);
                return (
                  <Box
                    key={eventKey(e)}
                    component="button"
                    type="button"
                    onClick={() => onSelect(e)}
                    aria-label={`All day, ${title}, ${KIND_LABEL[kind]}`}
                    aria-pressed={eventKey(e) === selectedKey}
                    {...dragProps(e)}
                    sx={{
                      display: 'block', width: '100%', minWidth: 0, boxSizing: 'border-box', textAlign: 'left',
                      font: 'inherit', fontSize: 12, fontWeight: 600, px: 0.875, py: 0.5, borderRadius: '4px',
                      border: look.border, background: look.bg, color: look.ink, cursor: 'pointer',
                      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      ...selectedRing(eventKey(e) === selectedKey),
                    }}
                  >
                    {title}
                  </Box>
                );
              })}
            </Box>
          ))}
        </Box>

        <Box sx={{ display: 'grid', gridTemplateColumns: gridCols, pt: 1.25 }}>
          <Box>
            {hours.map((h) => (
              <Box key={h} sx={{ height: hourPx, boxSizing: 'border-box', pr: 1, textAlign: 'right', fontFamily: MONO_FONT, fontSize: 11, color: 'text.secondary', transform: 'translateY(-8px)' }}>
                {hourLabel(h)}
              </Box>
            ))}
          </Box>
          {columns.map(({ day, key, timed }) => {
            const today = sameDay(day, now);
            return (
              <Box
                key={key}
                onDragOver={(ev) => {
                  if (!dragged.current) return;
                  ev.preventDefault();
                  ev.dataTransfer.dropEffect = 'move';
                  if (dropDay !== key) setDropDay(key);
                }}
                onDragLeave={() => setDropDay((k) => (k === key ? null : k))}
                onDrop={(ev) => {
                  ev.preventDefault();
                  const moved = dragged.current;
                  dragged.current = null;
                  setDropDay(null);
                  if (!moved || !onMove || sameDay(new Date(moved.start_time), day)) return;
                  onMove(moved, day);
                }}
                sx={{
                  position: 'relative', minWidth: 0, height: (end - start) * hourPx,
                  borderLeft: `1px solid ${line}`, borderBottom: `1px solid ${line}`,
                  bgcolor: today ? alpha(theme.palette.primary.main, 0.05) : 'background.default',
                  backgroundImage: `repeating-linear-gradient(to bottom, ${line} 0, ${line} 1px, transparent 1px, transparent ${hourPx}px)`,
                  outline: dropDay === key ? `2px dashed ${theme.palette.primary.main}` : 'none',
                  outlineOffset: '-2px',
                }}
              >
                {layoutDay(timed, start, end, hourPx).map(({ event: e, top, height, lane, lanes }) => {
                  const kind = kindFor(e);
                  const look = kindLook(theme, kind);
                  const k = eventKey(e);
                  const on = k === selectedKey;
                  const s = new Date(e.start_time);
                  const en = new Date(e.end_time);
                  const tall = height >= 40;
                  const title = titleFor(e);
                  const draggable = !!onMove && canDrag(e);
                  return (
                    <Box
                      key={k}
                      component="button"
                      type="button"
                      onClick={() => onSelect(e)}
                      aria-label={`${timeRange(s, en)}, ${title}, ${KIND_LABEL[kind]}`}
                      aria-pressed={on}
                      {...dragProps(e)}
                      sx={{
                        position: 'absolute', top: top + 1, height: height - 3,
                        left: `calc(${(lane / lanes) * 100}% + 3px)`, width: `calc(${100 / lanes}% - 6px)`,
                        boxSizing: 'border-box', overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: '1px',
                        p: tall ? '5px 7px' : '2px 7px', borderRadius: '4px', border: look.border, background: look.bg,
                        color: look.ink, font: 'inherit', textAlign: 'left', cursor: draggable ? 'grab' : 'pointer',
                        opacity: en <= now && !on ? 0.55 : 1,
                        ...selectedRing(on),
                      }}
                    >
                      <Box component="span" sx={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.25, fontFamily: monoTitle(e) ? MONO_FONT : 'inherit', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {tall ? title : `${clockLabel(s).replace(':00', '')} · ${title}`}
                      </Box>
                      {tall && (
                        <Box component="span" sx={{ fontFamily: MONO_FONT, fontSize: 10.5, lineHeight: 1.3, color: look.sub, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {timeRange(s, en)}
                          {kind === 'toVerify' ? ' · to verify' : ''}
                        </Box>
                      )}
                    </Box>
                  );
                })}
                {today && nowTop !== null && (
                  <Box aria-hidden sx={{ position: 'absolute', left: 0, right: 0, top: nowTop, height: 2, bgcolor: 'error.main', pointerEvents: 'none' }}>
                    <Box sx={{ position: 'absolute', left: -5, top: -4, width: 10, height: 10, borderRadius: '50%', bgcolor: 'error.main' }} />
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
      </Box>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', mt: 1.5, fontSize: 12.5, color: 'text.secondary' }}>
        {(['booked', 'toVerify', 'unavailable', 'note'] as const).map((kind) => {
          const look = kindLook(theme, kind);
          return (
            <Box key={kind} component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
              <Box component="span" sx={{ width: 12, height: 12, boxSizing: 'border-box', borderRadius: '3px', border: look.border, background: kind === 'unavailable' ? stripes(theme, 3) : look.bg }} />
              {KIND_LABEL[kind]}
            </Box>
          );
        })}
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <Box component="span" sx={{ width: 12, height: 12, borderRadius: '3px', bgcolor: 'brand.surface2' }} />
          Holiday
        </Box>
      </Box>
    </Box>
  );
}
