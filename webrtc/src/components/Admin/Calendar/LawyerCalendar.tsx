import React, { useState, useEffect, useMemo } from 'react';
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { getNamespacedAccountInfo } from "../../Utils/AuthContext";
import styles from './LawyerCalendar.module.css';
import { type CalendarEvent, fetchNostrCalendarEvents, publishCalendarEvent } from './NostrCalendar';
import AppCalendar from '../../Calendar/AppCalendar';
import EventDetailModal from '../../Calendar/EventDetailModal';
import { calendarEventToEvent } from '../../Calendar/types';
import { detectUserCountry, toRealUtcDate } from '../../Calendar/timezone';
import { useHolidays } from '../../Calendar/useHolidays';
import type { AppCalendarEventClickInfo, AppCalendarEventDropInfo, AppCalendarEventResizeInfo } from '../../Calendar/calendarTypes';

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

  const appCalendarEvents = useMemo(() => events.map(calendarEventToEvent), [events]);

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

  /** FullCalendar selection handler: prefills the modal's date/time fields from the dragged range. */
  const handleSelectSlot = (start: Date, end: Date, allDay?: boolean) => {
    // Convert from the library's fake-local Dates to real UTC Dates (boundary conversion)
    const realStart = toRealUtcDate(start);
    const realEnd = toRealUtcDate(end);

    // Selecting a range always means "create", never "keep editing the previous event".
    setEditingEventId(null);
    setEventTitle('');
    setEventDescription('');
    setSelectedStartDate(realStart);

    if (allDay) {
      // For all-day selections, end is exclusive (library convention: Jul 20-24 inclusive → end = Jul 25 00:00)
      // Undo the offset so the end-date field represents the last inclusive day
      const inclusiveEnd = new Date(realEnd.getTime() - 86400000);
      setSelectedEndDate(inclusiveEnd);
      setIsWholeDay(true);
    } else {
      // For timed selections, end is already the real end instant
      setSelectedEndDate(realEnd);
      setIsWholeDay(false);
      populateTimeFields(realStart, setStartHour, setStartMinute, setStartPeriod);
      populateTimeFields(realEnd, setEndHour, setEndMinute, setEndPeriod);
    }

    setShowAddModal(true);
  };

  /** Calendar date click handler: open modal with a 1-hour default duration. */
  const handleDateClick = (date: Date, allDay?: boolean) => {
    const realDate = toRealUtcDate(date);

    setEditingEventId(null);
    setEventTitle('');
    setEventDescription('');
    setSelectedStartDate(realDate);
    setSelectedEndDate(realDate);
    setIsWholeDay(allDay ?? false);

    if (allDay) {
      // Whole day: reset times to defaults
      setStartHour('09');
      setStartMinute('00');
      setStartPeriod('AM');
      setEndHour('10');
      setEndMinute('00');
      setEndPeriod('AM');
    } else {
      // Timed click: populate with UTC time + 1 hour default
      populateTimeFields(realDate, setStartHour, setStartMinute, setStartPeriod);

      // End time = 1 hour later
      const endDate = new Date(realDate);
      endDate.setUTCHours(realDate.getUTCHours() + 1, realDate.getUTCMinutes(), 0, 0);
      populateTimeFields(endDate, setEndHour, setEndMinute, setEndPeriod);
    }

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
  const handleEventClick = (info: AppCalendarEventClickInfo) => {
    const status = info.extendedProps.status as string;
    const source = (info.extendedProps.source as string) || 'api';
    const eventType_ = (info.extendedProps.event_type as 'unavailable' | 'note') || 'unavailable';

    setSelectedEvent({
      eventId: info.extendedProps.eventId as number,
      title: info.title || 'Event',
      description:
        (info.extendedProps.description as string | null) ||
        (info.extendedProps.reason as string | null) ||
        null,
      // The library hands back fake-local Dates — convert at the boundary, as everywhere else.
      start: toRealUtcDate(info.start),
      end: toRealUtcDate(info.end),
      canModify: status === 'unavailable' && source === 'api',
      status,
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

  // Handle event drag-drop (reschedule)
  const handleEventDrop = async (info: AppCalendarEventDropInfo) => {
    const status = info.extendedProps.status as string;
    const source = info.extendedProps.source as string || 'api';

    // Only allow drag for unavailable events from the API
    if (status !== 'unavailable' || source !== 'api') {
      info.revert();
      return;
    }

    try {
      // Convert from the library's fake-local Dates to real UTC Dates (boundary conversion)
      const realStart = toRealUtcDate(info.start);
      const realEnd = toRealUtcDate(info.end);

      const eventId = info.extendedProps.eventId as number;
      await api.patch(`/db_api/unavailable_slot/${eventId}`, {
        start_time: realStart.toISOString(),
        end_time: realEnd.toISOString(),
      });
      // Mirror the new times into React state. Without this the PATCH persists but `events`
      // keeps the old values, and the next setOption("events", …) push (any add/edit/delete)
      // snaps the dragged event back to where it was until a refresh.
      setEvents(prev => prev.map(e =>
        e.id === eventId
          ? { ...e, start_time: realStart.toISOString(), end_time: realEnd.toISOString() }
          : e
      ));
      showAlert('Slot rescheduled successfully', 'success');
    } catch (err) {
      showAlert(extractApiError(err), 'danger');
      console.error('[LawyerCalendar] Failed to reschedule slot:', err);
      info.revert();
    }
  };

  // Handle event resize (reschedule)
  const handleEventResize = async (info: AppCalendarEventResizeInfo) => {
    const status = info.extendedProps.status as string;
    const source = info.extendedProps.source as string || 'api';

    // Only allow resize for unavailable events from the API
    if (status !== 'unavailable' || source !== 'api') {
      info.revert();
      return;
    }

    try {
      // Convert from the library's fake-local Dates to real UTC Dates (boundary conversion)
      const realStart = toRealUtcDate(info.start);
      const realEnd = toRealUtcDate(info.end);

      const eventId = info.extendedProps.eventId as number;
      await api.patch(`/db_api/unavailable_slot/${eventId}`, {
        start_time: realStart.toISOString(),
        end_time: realEnd.toISOString(),
      });
      // Keep React state in sync with the persisted times — see handleEventDrop.
      setEvents(prev => prev.map(e =>
        e.id === eventId
          ? { ...e, start_time: realStart.toISOString(), end_time: realEnd.toISOString() }
          : e
      ));
      showAlert('Slot resized successfully', 'success');
    } catch (err) {
      showAlert(extractApiError(err), 'danger');
      console.error('[LawyerCalendar] Failed to resize slot:', err);
      info.revert();
    }
  };

  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>My Calendar</h1>
          <button
            className={styles.addButton}
            onClick={() => {
              const now = new Date();
              const utcDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
              setEditingEventId(null);
              setEventTitle('');
              setEventDescription('');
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
          <div className={styles.calendarCard}>
            <AppCalendar
              mode="manage"
              events={appCalendarEvents}
              holidays={holidays}
              onVisibleRangeChange={onVisibleRangeChange}
              onSelectSlot={handleSelectSlot}
              onDateClick={handleDateClick}
              onEventClick={handleEventClick}
              onEventDrop={handleEventDrop}
              onEventResize={handleEventResize}
            />
          </div>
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

        {/* Legend */}
        <div className={styles.legend}>
          <div className={styles.legendItem}>
            <div className={`${styles.legendColor} ${styles.bookedColor}`}></div>
            <span>Booked</span>
          </div>
          <div className={styles.legendItem}>
            <div className={`${styles.legendColor} ${styles.unavailableColor}`}></div>
            <span>Unavailable</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LawyerCalendar;
