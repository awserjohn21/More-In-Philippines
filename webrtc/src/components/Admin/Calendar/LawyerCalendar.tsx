import React, { useState, useEffect } from 'react';
import { useTheme, alpha } from '@mui/material';
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { getNamespacedAccountInfo } from "../../Utils/AuthContext";
import styles from './LawyerCalendar.module.css';
import { type CalendarEvent, fetchNostrCalendarEvents, publishCalendarEvent } from './NostrCalendar';
import { detectUserCountry } from '../../Calendar/timezone';
import { useHolidays } from '../../Calendar/useHolidays';
import LawyerTopBar from '../LawyerTopBar';
import LawyerMonthGrid, { LawyerDayDetailRail } from './LawyerMonthGrid';

interface BookingResponse {
  id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: 'booked' | 'unavailable';
  reason: string | null;
  event_type?: 'unavailable' | 'note' | null;
}

const PUBLISHED_BOOKING_IDS_KEY = 'autodrafter.publishedBookingIds';

function getPublishedBookingIds(): Set<number> {
  try {
    const raw = localStorage.getItem(PUBLISHED_BOOKING_IDS_KEY);
    return new Set(raw ? (JSON.parse(raw) as number[]) : []);
  } catch {
    return new Set();
  }
}

function markBookingPublished(id: number): void {
  try {
    const ids = getPublishedBookingIds();
    ids.add(id);
    localStorage.setItem(PUBLISHED_BOOKING_IDS_KEY, JSON.stringify([...ids]));
  } catch {
    // localStorage unavailable — non-fatal, just means we may republish next visit.
  }
}

/** Admin calendar: unavailable slots from API + Nostr, add/delete slots via FullCalendar select. */
const LawyerCalendar: React.FC = () => {
  const theme = useTheme();
  // Bridges the MUI theme into LawyerCalendar.module.css's plain CSS (no
  // hardcoded hex there) — CSS Modules can't read theme.palette.* directly,
  // so the values are set here as custom properties on the wrapper instead.
  const calendarVars = {
    // Page background — matches every other tab (Home/Counsel use
    // background.default directly); the wrapper previously used the paper
    // (card) color here, which read as flat white regardless of theme.
    '--cal-page-bg': theme.palette.background.default,
    '--cal-surface': theme.palette.background.paper,
    '--cal-surface-2': theme.palette.action.hover,
    '--cal-text': theme.palette.text.primary,
    '--cal-text-secondary': theme.palette.text.secondary,
    '--cal-border': theme.palette.divider,
    '--cal-accent': theme.palette.primary.main,
    '--cal-accent-hover': theme.palette.primary.dark,
    '--cal-accent-contrast': theme.palette.primary.contrastText,
    '--cal-accent-soft': alpha(theme.palette.primary.main, 0.12),
    '--cal-danger': theme.palette.error.main,
    '--cal-danger-soft': alpha(theme.palette.error.main, 0.14),
  } as React.CSSProperties;

  const timeInputStyle: React.CSSProperties = {
    width: '60px',
    padding: '8px',
    fontSize: '14px',
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: '4px',
    textAlign: 'center',
  };
  const periodButtonStyle = (active: boolean): React.CSSProperties => ({
    padding: '8px 16px',
    fontSize: '14px',
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: '4px',
    backgroundColor: active ? theme.palette.primary.main : theme.palette.background.paper,
    color: active ? theme.palette.primary.contrastText : theme.palette.text.primary,
    cursor: 'pointer',
    fontWeight: active ? 'bold' : 'normal',
  });

  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedStartDate, setSelectedStartDate] = useState<Date | null>(null);
  const [selectedEndDate, setSelectedEndDate] = useState<Date | null>(null);
  const [isWholeDay, setIsWholeDay] = useState(false);
  const [eventType, setEventType] = useState<'unavailable' | 'note'>('unavailable');
  const [viewSelectedDate, setViewSelectedDate] = useState<Date>(() => new Date());
  const { holidays } = useHolidays(detectUserCountry() ?? 'PH');
  // Real pending-request count, same /db_api/lawyer_bookings source and
  // attorney_confirmed check the Home tab's Requests rail uses — shown here
  // as a hint pointing back to Home, not duplicated as its own confirm flow.
  const [pendingRequestCount, setPendingRequestCount] = useState(0);

  useEffect(() => {
    let mounted = true;
    const fetchPendingCount = async () => {
      try {
        const { data } = await api.get<{ attorney_confirmed: boolean }[]>('/db_api/lawyer_bookings');
        const count = Array.isArray(data) ? data.filter((b) => !b.attorney_confirmed).length : 0;
        if (mounted) setPendingRequestCount(count);
      } catch (err) {
        console.warn('Could not fetch pending request count', err);
      }
    };
    fetchPendingCount();
    return () => { mounted = false; };
  }, []);

  // Start time inputs
  const [startHour, setStartHour] = useState('09');
  const [startMinute, setStartMinute] = useState('00');
  const [startPeriod, setStartPeriod] = useState<'AM' | 'PM'>('AM');

  // End time inputs
  const [endHour, setEndHour] = useState('10');
  const [endMinute, setEndMinute] = useState('00');
  const [endPeriod, setEndPeriod] = useState<'AM' | 'PM'>('AM');

  // Delete confirmation modal
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);

  // Edit mode for the Create/Edit Event modal — null means "creating a new
  // event"; a real id means "editing that event" (only ever set for
  // lawyer-created unavailable/note events, never booked or holidays — see
  // handleEventClick). Reuses the same modal/fields rather than a second one.
  const [editTargetId, setEditTargetId] = useState<number | null>(null);

  /** Fetches unavailable slots from API and Nostr, merges and sets events. */
  useEffect(() => {
    const fetchAllCalendarEvents = async () => {
      try {
        setLoading(true);

        // Derive npub from localStorage-backed accountInfo (survives page refresh)
        const accountInfo = getNamespacedAccountInfo('lawyer');
        const pubkeyHex = accountInfo?.pubkey as string | undefined;
        if (!pubkeyHex) {
          throw new Error('No lawyer identity found. Please log in again.');
        }

        // Fetch from both sources in parallel
        const [apiEvents, nostrEvents] = await Promise.all([
          // API fetch
          (async () => {
            const { data: bookings } = await api.get<BookingResponse[]>('/db_api/lawyer_unavailable_slots');

            return bookings.map(booking => ({
              id: booking.id,
              client_id: booking.client_id,
              start_time: booking.start_time,
              end_time: booking.end_time,
              status: booking.status,
              reason: booking.reason,
              event_type: booking.event_type
            }));
          })(),
          // Nostr fetch (pass hex pubkey directly, no encode/decode needed)
          fetchNostrCalendarEvents({
            relays: ['wss://relay.damus.io', 'wss://relay.nostr.band', 'ws://192.168.1.216:7777'],
            userPublicKey: pubkeyHex
          })
        ]);

        // Combine events from both sources, tagging each with its origin
        const taggedApiEvents = apiEvents.map(e => ({ ...e, source: 'api' as const }));
        const taggedNostrEvents = nostrEvents.map(e => ({ ...e, source: 'nostr' as const }));
        const combinedEvents = [...taggedApiEvents, ...taggedNostrEvents];
        setEvents(combinedEvents);

        // Reconcile: publish an anonymized "Busy" block for any client booking this
        // lawyer session hasn't announced to Nostr yet (no separate confirmation step
        // exists in the single-invoice payment flow, so the lawyer's own calendar view
        // is what triggers the publish). Fire-and-forget, never blocks the UI.
        const publishedIds = getPublishedBookingIds();
        for (const booking of apiEvents) {
          if (booking.status === 'booked' && !publishedIds.has(booking.id)) {
            void publishCalendarEvent({
              id: booking.id,
              startTime: new Date(booking.start_time),
              endTime: new Date(booking.end_time),
            }).then(() => markBookingPublished(booking.id));
          }
        }

      } catch (error) {
        console.error('Error fetching calendar events:', error);
        showAlert('Could not load your calendar. Please refresh to try again.', 'warning');
        setEvents([]);
      } finally {
        setLoading(false);
      }
    };

    fetchAllCalendarEvents();
  }, []);

  // Convert 12-hour format to 24-hour format
  const convertTo24Hour = (hour: string, period: 'AM' | 'PM'): number => {
    let hourNum = parseInt(hour);
    if (hourNum === 12) {
      hourNum = period === 'AM' ? 0 : 12;
    } else if (period === 'PM') {
      hourNum += 12;
    }
    return hourNum;
  };

  // Convert 24-hour to the modal's 12-hour + AM/PM fields (for pre-filling
  // the Edit form from an existing event's real start/end time).
  const convertTo12Hour = (hour24: number): { hour: string; period: 'AM' | 'PM' } => {
    const period: 'AM' | 'PM' = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    return { hour: String(hour12).padStart(2, '0'), period };
  };

  // Derives the same startTime/endTime the API expects from the modal's
  // current fields — shared by both create and update, so the two never
  // drift out of sync with each other.
  const computeModalTimeRange = (): { startTime: Date; endTime: Date } | null => {
    if (!selectedStartDate || !selectedEndDate) return null;

    let startTime: Date;
    let endTime: Date;

    if (isWholeDay) {
      // Whole day: 00:00:00 to 23:59:59 UTC
      startTime = new Date(selectedStartDate);
      startTime.setUTCHours(0, 0, 0, 0);

      endTime = new Date(selectedEndDate);
      endTime.setUTCHours(23, 59, 59, 999);
    } else {
      // Specific time range (can span multiple days)
      const startHour24 = convertTo24Hour(startHour, startPeriod);
      const endHour24 = convertTo24Hour(endHour, endPeriod);

      startTime = new Date(selectedStartDate);
      startTime.setUTCHours(startHour24, parseInt(startMinute), 0, 0);

      endTime = new Date(selectedEndDate);
      endTime.setUTCHours(endHour24, parseInt(endMinute), 0, 0);
    }

    return { startTime, endTime };
  };

  // Handle add unavailable slot or personal note
  const handleAddUnavailable = async () => {
    const range = computeModalTimeRange();
    if (!range) return;
    const { startTime, endTime } = range;

    // Client-side validation: ensure end time is after start time
    if (endTime <= startTime) {
      showAlert('End time must be after start time', 'danger');
      return;
    }

    const reason = eventType === 'note'
      ? (isWholeDay ? 'Personal note - all day' : 'Personal note')
      : (isWholeDay ? 'All day unavailable' : 'Personal time off');

    try {
      // UTC end-to-end: send proper UTC ISO strings, no naive-local stripping.
      const { data } = await api.post<{ id: number }>('/db_api/add_unavailable_slot', {
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        reason,
        status: 'unavailable',
        event_type: eventType,
      });

      const newEvent: CalendarEvent = {
        id: data.id,
        client_id: null,
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        status: 'unavailable',
        reason,
        event_type: eventType,
      };

      setEvents([...events, newEvent]);
      setShowAddModal(false);

      // Mirror to Nostr only for 'unavailable' type (not for personal notes)
      if (eventType === 'unavailable') {
        void publishCalendarEvent({ id: data.id, startTime, endTime });
      }
      resetModalState();
    } catch (err) {
      showAlert(extractApiError(err), 'danger');
      console.error('[LawyerCalendar] Failed to add event:', err);
    }
  };

  // Reschedule an existing lawyer-created event (unavailable/note) — real
  // backend support already existed (PATCH /db_api/unavailable_slot/{id},
  // its own doc comment says "(reschedule)") but had no frontend caller
  // until now. Only start/end time can change; type/reason are fixed once
  // created, same as the endpoint itself supports.
  const handleUpdateUnavailable = async () => {
    if (editTargetId === null) return;
    const range = computeModalTimeRange();
    if (!range) return;
    const { startTime, endTime } = range;

    if (endTime <= startTime) {
      showAlert('End time must be after start time', 'danger');
      return;
    }

    try {
      await api.patch(`/db_api/unavailable_slot/${editTargetId}`, {
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
      });

      setEvents(events.map(e =>
        e.id === editTargetId
          ? { ...e, start_time: startTime.toISOString(), end_time: endTime.toISOString() }
          : e
      ));
      setShowAddModal(false);

      // Same reflection channel new/cancelled slots already use — republish
      // under the same slot id so relays treat it as a NIP-33 replace, not a
      // second event.
      if (eventType === 'unavailable') {
        void publishCalendarEvent({ id: editTargetId, startTime, endTime });
      }
      showAlert('Event updated successfully', 'success');
      resetModalState();
    } catch (err) {
      showAlert(extractApiError(err), 'danger');
      console.error('[LawyerCalendar] Failed to update event:', err);
    }
  };

  // Pre-fills the Create/Edit modal's fields from a real existing event, so
  // Edit opens on its actual current start/end/type instead of blank/"today".
  const populateModalFromEvent = (event: CalendarEvent) => {
    const start = new Date(event.start_time);
    const end = new Date(event.end_time);
    const wholeDay = start.getUTCHours() === 0 && start.getUTCMinutes() === 0
      && end.getUTCHours() === 23 && end.getUTCMinutes() === 59;

    setSelectedStartDate(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())));
    setSelectedEndDate(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate())));
    setIsWholeDay(wholeDay);
    setEventType(event.event_type === 'note' ? 'note' : 'unavailable');

    const startParts = convertTo12Hour(start.getUTCHours());
    setStartHour(startParts.hour);
    setStartMinute(String(start.getUTCMinutes()).padStart(2, '0'));
    setStartPeriod(startParts.period);

    const endParts = convertTo12Hour(end.getUTCHours());
    setEndHour(endParts.hour);
    setEndMinute(String(end.getUTCMinutes()).padStart(2, '0'));
    setEndPeriod(endParts.period);
  };

  // Reset modal state (also clears edit mode, so every close/cancel path
  // returns to "create" by default without needing to repeat this elsewhere).
  const resetModalState = () => {
    setSelectedStartDate(null);
    setSelectedEndDate(null);
    setIsWholeDay(false);
    setEventType('unavailable');
    setStartHour('09');
    setStartMinute('00');
    setStartPeriod('AM');
    setEndHour('10');
    setEndMinute('00');
    setEndPeriod('AM');
    setEditTargetId(null);
  };

  // Handle event chip/row click — opens the Create/Edit modal in edit mode
  // (pre-filled from the real event), with both Save and Cancel Event
  // actions available from there. The brief's month grid and day rail are
  // click-only (no drag-to-reschedule interaction, so the old
  // handleEventDrop/handleEventResize FullCalendar handlers are gone too,
  // not just this one adapted).
  const handleEventClick = (event: CalendarEvent) => {
    // Only lawyer-created events are editable/cancelable here — never a real
    // client booking (a different operation, not built yet) and never a
    // Nostr-mirrored entry (no real id on this side to PATCH/cancel).
    if (event.status === 'unavailable' && (event.source ?? 'api') === 'api') {
      populateModalFromEvent(event);
      setEditTargetId(event.id);
      setShowAddModal(true);
    }
  };

  // Confirm delete handler
  const handleConfirmDelete = async () => {
    if (deleteTargetId === null) return;

    try {
      await api.post(`/db_api/unavailable_slot/${deleteTargetId}/cancel`);
      setEvents(events.filter(e => e.id !== deleteTargetId));
      setShowDeleteModal(false);
      setDeleteTargetId(null);
      showAlert('Unavailable slot cancelled successfully', 'success');
    } catch (err) {
      showAlert(extractApiError(err), 'danger');
      console.error('[LawyerCalendar] Failed to cancel slot:', err);
    }
  };

  return (
    <div className={styles.wrapper} style={calendarVars}>
      <LawyerTopBar activeTab="schedule" />
      <div className={styles.container}>
        <div className={styles.header}>
          <div>
            <p style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.18em', color: 'var(--cal-text-secondary)', margin: '0 0 6px' }}>
              My Calendar
            </p>
            <h1 className={styles.title} style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontSize: '2.3rem', letterSpacing: '0.03em' }}>
              Schedule
            </h1>
          </div>
          <button
            className={styles.addButton}
            onClick={() => {
              const now = new Date();
              const utcDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
              setEditTargetId(null);
              setSelectedStartDate(utcDate);
              setSelectedEndDate(utcDate);
              setEventType('unavailable');
              setShowAddModal(true);
            }}
          >
            + Create Event
          </button>
        </div>

        {loading ? (
          <div className={styles.calendarCard}>
            <div className={styles.calendarCard}>
              Loading calendar...
            </div>
          </div>
        ) : (
          // Two-column body — minmax(0,1fr) + 320px rail — per the Lawyer
          // View brief's §4 Schedule tab spec. MonthGrid/DayDetailRail are
          // purpose-built (not AppCalendar); see their own file for why.
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 22, alignItems: 'start' }} className={styles.scheduleBody}>
            <LawyerMonthGrid
              events={events}
              holidays={holidays}
              selectedDate={viewSelectedDate}
              onSelectDate={setViewSelectedDate}
              onEventClick={handleEventClick}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
              <LawyerDayDetailRail
                selectedDate={viewSelectedDate}
                events={events}
                holidays={holidays}
                onEventClick={handleEventClick}
              />

              {pendingRequestCount > 0 && (
                <div
                  style={{
                    background: 'var(--cal-surface)',
                    border: '1px dashed var(--cal-border)',
                    borderRadius: 16,
                    padding: '15px 16px',
                    fontSize: '0.7rem',
                    color: 'var(--cal-text-secondary)',
                    lineHeight: 1.6,
                  }}
                >
                  {pendingRequestCount} pending request{pendingRequestCount === 1 ? '' : 's'} — confirm{' '}
                  {pendingRequestCount === 1 ? 'it' : 'them'} from Home to lock the slot.
                </div>
              )}

              {/* Real upcoming holidays — moved here from the Home tab, next
                  to the calendar they actually block, rather than a separate
                  card on the dashboard. */}
              <div
                style={{
                  background: 'var(--cal-surface)',
                  border: '1px solid var(--cal-border)',
                  borderRadius: 16,
                  boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                  padding: '18px',
                }}
              >
                <p style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 500, fontSize: '1.2rem', margin: '0 0 12px' }}>
                  Upcoming Holidays
                </p>
                {holidays.filter((h) => new Date(h.date) >= new Date()).slice(0, 5).length > 0 ? (
                  holidays
                    .filter((h) => new Date(h.date) >= new Date())
                    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
                    .slice(0, 5)
                    .map((holiday, idx) => (
                      <p key={idx} style={{ fontSize: '0.8rem', color: 'var(--cal-text)', margin: '0 0 8px' }}>
                        {new Date(holiday.date).toLocaleDateString()} - {holiday.localName}
                      </p>
                    ))
                ) : (
                  <p style={{ fontSize: '0.8rem', color: 'var(--cal-text-secondary)', margin: 0 }}>
                    No upcoming holidays in the next period
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Add Availability Modal */}
        {showAddModal && (
          <div className={styles.modalOverlay} onClick={() => {
            setShowAddModal(false);
            resetModalState();
          }}>
            <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
              <h3 className={styles.modalTitle}>{editTargetId !== null ? 'Edit Event' : 'Create Event'}</h3>

              <div className={styles.formGroup}>
                <label className={styles.label}>Event Type</label>
                <select
                  className={styles.input}
                  value={eventType}
                  onChange={(e) => setEventType(e.target.value as 'unavailable' | 'note')}
                  disabled={editTargetId !== null}
                  title={editTargetId !== null ? "Type can't be changed after creation" : undefined}
                >
                  <option value="unavailable">Mark Unavailable</option>
                  <option value="note">Personal Note</option>
                </select>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Start Date</label>
                <input
                  type="date"
                  className={styles.input}
                  value={selectedStartDate ? `${String(selectedStartDate.getUTCFullYear()).padStart(4, '0')}-${String(selectedStartDate.getUTCMonth() + 1).padStart(2, '0')}-${String(selectedStartDate.getUTCDate()).padStart(2, '0')}` : ''}
                  onChange={(e) => {
                    if (e.target.value) {
                      const [year, month, day] = e.target.value.split('-').map(Number);
                      const newDate = new Date(Date.UTC(year, month - 1, day));
                      setSelectedStartDate(newDate);
                      // If end date isn't set yet, default it to the start date
                      if (!selectedEndDate) {
                        setSelectedEndDate(newDate);
                      }
                    }
                  }}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>End Date</label>
                <input
                  type="date"
                  className={styles.input}
                  value={selectedEndDate ? `${String(selectedEndDate.getUTCFullYear()).padStart(4, '0')}-${String(selectedEndDate.getUTCMonth() + 1).padStart(2, '0')}-${String(selectedEndDate.getUTCDate()).padStart(2, '0')}` : ''}
                  onChange={(e) => {
                    if (e.target.value) {
                      const [year, month, day] = e.target.value.split('-').map(Number);
                      const newDate = new Date(Date.UTC(year, month - 1, day));
                      setSelectedEndDate(newDate);
                    }
                  }}
                />
              </div>

              {/* Whole Day Checkbox */}
              <div className={styles.formGroup}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={isWholeDay}
                    onChange={(e) => setIsWholeDay(e.target.checked)}
                    style={{ cursor: 'pointer', width: '16px', height: '16px' }}
                  />
                  <span>Mark entire day as unavailable</span>
                </label>
              </div>

              {/* Time Inputs - Only show if not whole day */}
              {!isWholeDay && (
                <>
                  {/* Start Time */}
                  <div className={styles.formGroup}>
                    <label className={styles.label}>Start Time</label>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="number"
                        min="1"
                        max="12"
                        value={startHour}
                        onChange={(e) => {
                          const val = e.target.value;
                          setStartHour(val === "" ? "" : val);
                        }}
                        onBlur={() => {
                          if (startHour !== "") {
                            setStartHour(startHour.padStart(2, '0'));
                          }
                        }}
                        style={timeInputStyle}
                        placeholder="HH"
                      />
                      <span style={{ fontSize: '18px', fontWeight: 'bold' }}>:</span>
                      <input
                        type="number"
                        min="0"
                        max="59"
                        value={startMinute}
                        onChange={(e) => {
                          const val = e.target.value;
                          setStartMinute(val === "" ? "" : val);
                        }}
                        onBlur={() => {
                          if (startMinute !== "") {
                            setStartMinute(startMinute.padStart(2, '0'));
                          }
                        }}
                        style={timeInputStyle}
                        placeholder="MM"
                      />
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          onClick={() => setStartPeriod('AM')}
                          style={periodButtonStyle(startPeriod === 'AM')}
                        >
                          AM
                        </button>
                        <button
                          onClick={() => setStartPeriod('PM')}
                          style={periodButtonStyle(startPeriod === 'PM')}
                        >
                          PM
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* End Time */}
                  <div className={styles.formGroup}>
                    <label className={styles.label}>End Time</label>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="number"
                        min="1"
                        max="12"
                        value={endHour}
                        onChange={(e) => {
                          const val = e.target.value;
                          setEndHour(val === "" ? "" : val);
                        }}
                        onBlur={() => {
                          if (endHour !== "") {
                            setEndHour(endHour.padStart(2, '0'));
                          }
                        }}
                        style={timeInputStyle}
                        placeholder="HH"
                      />
                      <span style={{ fontSize: '18px', fontWeight: 'bold' }}>:</span>
                      <input
                        type="number"
                        min="0"
                        max="59"
                        value={endMinute}
                        onChange={(e) => {
                          const val = e.target.value;
                          setEndMinute(val === "" ? "" : val);
                        }}
                        onBlur={() => {
                          if (endMinute !== "") {
                            setEndMinute(endMinute.padStart(2, '0'));
                          }
                        }}
                        style={timeInputStyle}
                        placeholder="MM"
                      />
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          onClick={() => setEndPeriod('AM')}
                          style={periodButtonStyle(endPeriod === 'AM')}
                        >
                          AM
                        </button>
                        <button
                          onClick={() => setEndPeriod('PM')}
                          style={periodButtonStyle(endPeriod === 'PM')}
                        >
                          PM
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div className={styles.modalActions}>
                {editTargetId !== null && (
                  <button
                    className={styles.submitButton}
                    style={{ backgroundColor: theme.palette.error.main }}
                    onClick={() => {
                      setDeleteTargetId(editTargetId);
                      setShowDeleteModal(true);
                      setShowAddModal(false);
                      resetModalState();
                    }}
                  >
                    Cancel Event
                  </button>
                )}
                <button
                  className={styles.cancelButton}
                  onClick={() => {
                    setShowAddModal(false);
                    resetModalState();
                  }}
                >
                  Close
                </button>
                <button
                  className={styles.submitButton}
                  onClick={editTargetId !== null ? handleUpdateUnavailable : handleAddUnavailable}
                  disabled={!selectedStartDate || !selectedEndDate}
                >
                  {editTargetId !== null ? 'Save Changes' : 'Create Event'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete Confirmation Modal */}
        {showDeleteModal && (
          <div className={styles.modalOverlay} onClick={() => setShowDeleteModal(false)}>
            <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
              <h3 className={styles.modalTitle}>Cancel Unavailable Slot</h3>
              <p style={{ marginBottom: '20px' }}>
                Are you sure you want to cancel this unavailable slot? This action will mark it as cancelled and it will no longer appear on your calendar.
              </p>
              <div className={styles.modalActions}>
                <button
                  className={styles.cancelButton}
                  onClick={() => {
                    setShowDeleteModal(false);
                    setDeleteTargetId(null);
                  }}
                >
                  Keep
                </button>
                <button
                  className={styles.submitButton}
                  onClick={handleConfirmDelete}
                  style={{ backgroundColor: theme.palette.error.main }}
                >
                  Cancel Slot
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
};

export default LawyerCalendar;
