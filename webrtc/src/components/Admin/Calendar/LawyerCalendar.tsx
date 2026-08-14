import React, { useState, useEffect, useMemo } from 'react';
import { Box, Button, Typography } from '@mui/material';
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { getNamespacedAccountInfo } from "../../Utils/AuthContext";
import styles from './LawyerCalendar.module.css';
import { type CalendarEvent, fetchNostrCalendarEvents, publishCalendarEvent } from './NostrCalendar';
import EventDetailModal from '../../Calendar/EventDetailModal';
import { detectUserCountry } from '../../Calendar/timezone';
import { useHolidays } from '../../Calendar/useHolidays';
import LawyerMonthGrid, { LawyerDayDetailRail } from './LawyerMonthGrid';

interface BookingResponse {
  id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: 'booked' | 'unavailable';
  reason: string | null;
  event_type?: 'unavailable' | 'note' | null;
  title?: string | null;
  description?: string | null;
}

/** What the detail modal is currently showing. Null when closed. */
interface SelectedEvent {
  eventId: number;
  title: string;
  description: string | null;
  start: Date;
  end: Date;
  /** True only for API-sourced 'unavailable'/'note' rows — the lawyer's own editable events. */
  canModify: boolean;
  status: string;
  eventType: 'unavailable' | 'note';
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
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  /** Day the month grid has highlighted — drives the detail rail and prefills Create Event. */
  const [viewSelectedDate, setViewSelectedDate] = useState<Date>(() => new Date());
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedStartDate, setSelectedStartDate] = useState<Date | null>(null);
  const [selectedEndDate, setSelectedEndDate] = useState<Date | null>(null);
  const [isWholeDay, setIsWholeDay] = useState(false);
  const [eventType, setEventType] = useState<'unavailable' | 'note'>('unavailable');
  const [eventTitle, setEventTitle] = useState('');
  const [eventDescription, setEventDescription] = useState('');
  /** Non-null when the Create modal is being reused to edit an existing event. */
  const [editingEventId, setEditingEventId] = useState<number | null>(null);
  const { holidays, onVisibleRangeChange } = useHolidays(detectUserCountry() ?? 'PH');

  // useHolidays only fetches the mount year up front; this keeps years the lawyer
  // navigates to populated too. The month grid owns its own view state, so key off
  // the selected day — the one signal it does surface.
  useEffect(() => {
    onVisibleRangeChange(viewSelectedDate, viewSelectedDate);
  }, [viewSelectedDate, onVisibleRangeChange]);

  const upcomingHolidays = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return holidays
      .filter((h) => new Date(h.date) >= today)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(0, 5);
  }, [holidays]);

  // Start time inputs
  const [startHour, setStartHour] = useState('09');
  const [startMinute, setStartMinute] = useState('00');
  const [startPeriod, setStartPeriod] = useState<'AM' | 'PM'>('AM');

  // End time inputs
  const [endHour, setEndHour] = useState('10');
  const [endMinute, setEndMinute] = useState('00');
  const [endPeriod, setEndPeriod] = useState<'AM' | 'PM'>('AM');

  // Event detail modal (what a click now opens, instead of jumping straight to delete)
  const [selectedEvent, setSelectedEvent] = useState<SelectedEvent | null>(null);

  // Delete confirmation modal
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);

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
              event_type: booking.event_type,
              title: booking.title,
              description: booking.description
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

  // Populate the 12-hour time-input fields from a Date using UTC methods (matches AppCalendar's UTC timezone).
  const populateTimeFields = (date: Date, setHour: (h: string) => void, setMinute: (m: string) => void, setPeriod: (p: 'AM' | 'PM') => void) => {
    const h = date.getUTCHours();
    const period: 'AM' | 'PM' = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    setHour(String(hour12).padStart(2, '0'));
    setMinute(String(date.getUTCMinutes()).padStart(2, '0'));
    setPeriod(period);
  };

  /**
   * Open the Create modal prefilled for a given day. The month grid builds its cells as
   * local Dates, so read local Y/M/D and re-express them as UTC — the same boundary the
   * modal and the API both work in.
   */
  const openCreateModalFor = (day: Date) => {
    const utcDate = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()));

    setEditingEventId(null);
    setEventTitle('');
    setEventDescription('');
    setSelectedStartDate(utcDate);
    setSelectedEndDate(utcDate);
    setIsWholeDay(false);
    setEventType('unavailable');
    setStartHour('09');
    setStartMinute('00');
    setStartPeriod('AM');
    setEndHour('10');
    setEndMinute('00');
    setEndPeriod('AM');
    setShowAddModal(true);
  };

  // Handle add (or, when editingEventId is set, edit) of an unavailable slot / personal note
  const handleAddUnavailable = async () => {
    if (!selectedStartDate || !selectedEndDate) return;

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

    // Client-side validation: ensure end time is after start time
    if (endTime <= startTime) {
      showAlert('End time must be after start time', 'danger');
      return;
    }

    // `reason` remains the legacy boilerplate label the Nostr mirror and pre-025 rows rely on;
    // the lawyer's own text now lives in title/description.
    const reason = eventType === 'note'
      ? (isWholeDay ? 'Personal note - all day' : 'Personal note')
      : (isWholeDay ? 'All day unavailable' : 'Personal time off');

    const trimmedTitle = eventTitle.trim();
    const trimmedDescription = eventDescription.trim();

    try {
      if (editingEventId !== null) {
        // Edit path: PATCH the existing row rather than creating a second one.
        await api.patch(`/db_api/unavailable_slot/${editingEventId}`, {
          start_time: startTime.toISOString(),
          end_time: endTime.toISOString(),
          title: trimmedTitle,
          description: trimmedDescription,
          event_type: eventType,
        });

        setEvents(events.map(e =>
          e.id === editingEventId
            ? {
                ...e,
                start_time: startTime.toISOString(),
                end_time: endTime.toISOString(),
                title: trimmedTitle,
                description: trimmedDescription,
                event_type: eventType,
              }
            : e
        ));
        setShowAddModal(false);
        resetModalState();
        showAlert('Event updated successfully', 'success');
        return;
      }

      // UTC end-to-end: send proper UTC ISO strings, no naive-local stripping.
      const { data } = await api.post<{ id: number }>('/db_api/add_unavailable_slot', {
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        reason,
        status: 'unavailable',
        event_type: eventType,
        title: trimmedTitle,
        description: trimmedDescription,
      });

      const newEvent: CalendarEvent = {
        id: data.id,
        client_id: null,
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        status: 'unavailable',
        reason,
        event_type: eventType,
        title: trimmedTitle,
        description: trimmedDescription,
        source: 'api',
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
      console.error('[LawyerCalendar] Failed to save event:', err);
    }
  };

  // Reset modal state
  const resetModalState = () => {
    setSelectedStartDate(null);
    setSelectedEndDate(null);
    setIsWholeDay(false);
    setEventType('unavailable');
    setEventTitle('');
    setEventDescription('');
    setEditingEventId(null);
    setStartHour('09');
    setStartMinute('00');
    setStartPeriod('AM');
    setEndHour('10');
    setEndMinute('00');
    setEndPeriod('AM');
  };

  /**
   * Opens the event-detail modal for ANY clicked event.
   *
   * Previously this jumped straight to the delete confirmation for editable events and did
   * nothing at all for the rest. Now every event opens a detail view; Edit/Delete are offered
   * only for the lawyer's own API-sourced rows (booked slots and Nostr mirrors are read-only).
   */
  const handleEventClick = (event: CalendarEvent) => {
    const source = event.source ?? 'api';
    const eventType_ = event.event_type || 'unavailable';

    setSelectedEvent({
      eventId: event.id,
      // `title` only exists on API rows created after migration 025; `reason` is the
      // legacy label Nostr-sourced events still carry. Same fallback order as before.
      title: event.title || event.reason || (eventType_ === 'note' ? 'Note' : 'Event'),
      description: event.description || event.reason || null,
      // Real ISO timestamps straight from the data layer — no fake-local Date to
      // unwind here, unlike the AppCalendar path this replaced.
      start: new Date(event.start_time),
      end: new Date(event.end_time),
      canModify: event.status === 'unavailable' && source === 'api',
      status: event.status,
      eventType: eventType_,
    });
  };

  /** Detail modal → Edit: reuse the Create modal, prefilled, in edit mode. */
  const handleEditSelected = () => {
    if (!selectedEvent) return;
    const { start, end } = selectedEvent;

    setEditingEventId(selectedEvent.eventId);
    setEventTitle(selectedEvent.title);
    setEventDescription(selectedEvent.description ?? '');
    setEventType(selectedEvent.eventType);
    setSelectedStartDate(start);
    setSelectedEndDate(end);
    setIsWholeDay(false);
    populateTimeFields(start, setStartHour, setStartMinute, setStartPeriod);
    populateTimeFields(end, setEndHour, setEndMinute, setEndPeriod);

    setSelectedEvent(null);
    setShowAddModal(true);
  };

  /** Detail modal → Delete: hand off to the existing confirmation step. */
  const handleDeleteSelected = () => {
    if (!selectedEvent) return;
    setDeleteTargetId(selectedEvent.eventId);
    setSelectedEvent(null);
    setShowDeleteModal(true);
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
    // Outer chrome (wrapper/container/header/button/card) is themed via MUI `sx`
    // rather than the shared LawyerCalendar.module.css classes — that CSS module is
    // still hardcoded-hex and shared with AdminCalendar.tsx (widening or re-theming
    // those classes directly would also change that unrelated page). The module's
    // modal/form classes are untouched and still used below for the Create/Edit modal.
    // height (not minHeight) pinned to the viewport minus LawyerTopBar's fixed 74px —
    // lets the calendar body scroll internally (below) while the header and legend
    // stay on-screen, instead of the whole page growing past the viewport and pushing
    // the legend below the fold.
    <Box sx={{ bgcolor: 'background.default', height: 'calc(100vh - 74px)', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ maxWidth: '90rem', mx: 'auto', width: '100%', px: { xs: 2, sm: 3 }, py: { xs: 3, sm: 4 }, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, flexWrap: 'wrap', gap: 2, flexShrink: 0 }}>
          <Box>
            <Typography variant="overline" color="text.secondary" sx={{ display: 'block' }}>
              My Calendar
            </Typography>
            <Typography
              sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontSize: '2.3rem', letterSpacing: '0.03em', color: 'text.primary', lineHeight: 1.15 }}
            >
              Schedule
            </Typography>
          </Box>
          <Button
            variant="contained"
            onClick={() => openCreateModalFor(viewSelectedDate)}
            sx={{ borderRadius: 5, textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700 }}
          >
            + Create Event
          </Button>
        </Box>

        {loading ? (
          <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: 3, boxShadow: 1, p: 3, mb: 3, flexShrink: 0 }}>
            Loading calendar...
          </Box>
        ) : (
          // Two-column body — month grid + 320px day rail — per the Lawyer View brief's
          // §4 Schedule tab spec. Purpose-built (LawyerMonthGrid), deliberately not the
          // shared AppCalendar widget, which other consumers keep with their own specs.
          // flex:1 + its own overflow-y scroll keeps this the only part of the page that
          // scrolls, so the header above and the legend below always stay on-screen.
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) 320px' },
              gap: 2.75,
              alignItems: 'start',
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              mb: 2,
            }}
          >
            <LawyerMonthGrid
              events={events}
              holidays={holidays}
              selectedDate={viewSelectedDate}
              onSelectDate={setViewSelectedDate}
              onEventClick={handleEventClick}
            />
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.75 }}>
              <LawyerDayDetailRail
                selectedDate={viewSelectedDate}
                events={events}
                holidays={holidays}
                onEventClick={handleEventClick}
              />

              {/* Real upcoming holidays — kept next to the calendar they actually block. */}
              <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: 3, boxShadow: 1, p: '18px' }}>
                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 500, fontSize: '1.2rem', mb: 1.5 }}>
                  Upcoming Holidays
                </Typography>
                {upcomingHolidays.length > 0 ? (
                  upcomingHolidays.map((holiday) => (
                    <Typography key={`${holiday.date}-${holiday.localName}`} variant="body2" color="text.primary" sx={{ mb: 1 }}>
                      {new Date(holiday.date).toLocaleDateString()} — {holiday.localName}
                    </Typography>
                  ))
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    No upcoming holidays in the next period
                  </Typography>
                )}
              </Box>
            </Box>
          </Box>
        )}

        {/* Event Detail Modal — what clicking any event now opens */}
        {selectedEvent && (
          <EventDetailModal
            open
            title={selectedEvent.title}
            description={selectedEvent.description}
            start={selectedEvent.start}
            end={selectedEvent.end}
            meta={[
              {
                label: 'Type',
                value:
                  selectedEvent.status === 'booked'
                    ? 'Booked'
                    : selectedEvent.eventType === 'note'
                      ? 'Personal Note'
                      : 'Unavailable',
              },
              {
                // The backend's `status` field is booking-machinery, not a user-facing label —
                // both 'unavailable' and 'note' event_types report status: "unavailable" there,
                // which previously rendered as a contradictory second "Status: Unavailable" row
                // on personal notes (which don't block booking at all). Derive booking impact
                // from event_type instead of echoing that raw field.
                label: 'Blocks booking',
                value:
                  selectedEvent.status === 'booked'
                    ? 'Yes'
                    : selectedEvent.eventType === 'note'
                      ? 'No — visible to you only'
                      : 'Yes',
              },
            ]}
            onEdit={selectedEvent.canModify ? handleEditSelected : undefined}
            onDelete={selectedEvent.canModify ? handleDeleteSelected : undefined}
            onClose={() => setSelectedEvent(null)}
          />
        )}

        {/* Add Availability Modal */}
        {showAddModal && (
          <div className={styles.modalOverlay} onClick={() => {
            setShowAddModal(false);
            resetModalState();
          }}>
            <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
              <h3 className={styles.modalTitle}>{editingEventId !== null ? 'Edit Event' : 'Create Event'}</h3>

              <div className={styles.formGroup}>
                <label className={styles.label}>Title</label>
                <input
                  type="text"
                  className={styles.input}
                  value={eventTitle}
                  maxLength={120}
                  placeholder={eventType === 'note' ? 'Personal Note' : 'Unavailable'}
                  onChange={(e) => setEventTitle(e.target.value)}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Description</label>
                <textarea
                  className={styles.input}
                  value={eventDescription}
                  rows={3}
                  maxLength={2000}
                  placeholder="Optional details shown when you open this event"
                  onChange={(e) => setEventDescription(e.target.value)}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Event Type</label>
                <select
                  className={styles.input}
                  value={eventType}
                  onChange={(e) => setEventType(e.target.value as 'unavailable' | 'note')}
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
                        style={{
                          width: '60px',
                          padding: '8px',
                          fontSize: '14px',
                          border: '1px solid #ddd',
                          borderRadius: '4px',
                          textAlign: 'center'
                        }}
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
                        style={{
                          width: '60px',
                          padding: '8px',
                          fontSize: '14px',
                          border: '1px solid #ddd',
                          borderRadius: '4px',
                          textAlign: 'center'
                        }}
                        placeholder="MM"
                      />
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          onClick={() => setStartPeriod('AM')}
                          style={{
                            padding: '8px 16px',
                            fontSize: '14px',
                            border: '1px solid #ddd',
                            borderRadius: '4px',
                            backgroundColor: startPeriod === 'AM' ? '#007bff' : '#fff',
                            color: startPeriod === 'AM' ? '#fff' : '#333',
                            cursor: 'pointer',
                            fontWeight: startPeriod === 'AM' ? 'bold' : 'normal'
                          }}
                        >
                          AM
                        </button>
                        <button
                          onClick={() => setStartPeriod('PM')}
                          style={{
                            padding: '8px 16px',
                            fontSize: '14px',
                            border: '1px solid #ddd',
                            borderRadius: '4px',
                            backgroundColor: startPeriod === 'PM' ? '#007bff' : '#fff',
                            color: startPeriod === 'PM' ? '#fff' : '#333',
                            cursor: 'pointer',
                            fontWeight: startPeriod === 'PM' ? 'bold' : 'normal'
                          }}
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
                        style={{
                          width: '60px',
                          padding: '8px',
                          fontSize: '14px',
                          border: '1px solid #ddd',
                          borderRadius: '4px',
                          textAlign: 'center'
                        }}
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
                        style={{
                          width: '60px',
                          padding: '8px',
                          fontSize: '14px',
                          border: '1px solid #ddd',
                          borderRadius: '4px',
                          textAlign: 'center'
                        }}
                        placeholder="MM"
                      />
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          onClick={() => setEndPeriod('AM')}
                          style={{
                            padding: '8px 16px',
                            fontSize: '14px',
                            border: '1px solid #ddd',
                            borderRadius: '4px',
                            backgroundColor: endPeriod === 'AM' ? '#007bff' : '#fff',
                            color: endPeriod === 'AM' ? '#fff' : '#333',
                            cursor: 'pointer',
                            fontWeight: endPeriod === 'AM' ? 'bold' : 'normal'
                          }}
                        >
                          AM
                        </button>
                        <button
                          onClick={() => setEndPeriod('PM')}
                          style={{
                            padding: '8px 16px',
                            fontSize: '14px',
                            border: '1px solid #ddd',
                            borderRadius: '4px',
                            backgroundColor: endPeriod === 'PM' ? '#007bff' : '#fff',
                            color: endPeriod === 'PM' ? '#fff' : '#333',
                            cursor: 'pointer',
                            fontWeight: endPeriod === 'PM' ? 'bold' : 'normal'
                          }}
                        >
                          PM
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div className={styles.modalActions}>
                <button
                  className={styles.cancelButton}
                  onClick={() => {
                    setShowAddModal(false);
                    resetModalState();
                  }}
                >
                  Cancel
                </button>
                <button
                  className={styles.submitButton}
                  onClick={handleAddUnavailable}
                  disabled={!selectedStartDate || !selectedEndDate}
                >
                  {editingEventId !== null ? 'Save Changes' : 'Create Event'}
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
                  style={{ backgroundColor: '#dc3545' }}
                >
                  Cancel Slot
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Legend — themed via sx (not the shared .legend* CSS classes, which are
            hardcoded-hex and unused by any other consumer, confirmed via grep). */}
        <Box sx={{ display: 'flex', gap: 4, justifyContent: 'center', p: 2, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: 2, flexShrink: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, fontSize: '0.875rem', color: 'text.secondary' }}>
            <Box sx={{ width: 16, height: 16, borderRadius: 0.5, bgcolor: 'error.light', border: '1px solid', borderColor: 'error.main' }} />
            <span>Booked</span>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, fontSize: '0.875rem', color: 'text.secondary' }}>
            <Box sx={{ width: 16, height: 16, borderRadius: 0.5, bgcolor: 'action.selected', border: '1px solid', borderColor: 'divider' }} />
            <span>Unavailable</span>
          </Box>
        </Box>
      </Box>
    </Box>
  );
};

export default LawyerCalendar;
