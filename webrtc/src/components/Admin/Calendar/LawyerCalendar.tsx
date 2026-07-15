import React, { useState, useEffect, useMemo } from 'react';
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import styles from './LawyerCalendar.module.css';
import { type CalendarEvent, fetchNostrCalendarEvents, waitForCookie, publishCalendarEvent } from './NostrCalendar';
import { nip19 } from 'nostr-tools';
import AppCalendar from '../../Calendar/AppCalendar';
import { calendarEventToEvent } from '../../Calendar/types';
import { fetchHolidays, type PublicHoliday } from '../../Calendar/holidays';
import { detectUserCountry } from '../../Calendar/timezone';

interface BookingResponse {
  id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: 'booked' | 'unavailable';
  reason: string | null;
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
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [isWholeDay, setIsWholeDay] = useState(false);
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);

  // Start time inputs
  const [startHour, setStartHour] = useState('09');
  const [startMinute, setStartMinute] = useState('00');
  const [startPeriod, setStartPeriod] = useState<'AM' | 'PM'>('AM');

  // End time inputs
  const [endHour, setEndHour] = useState('10');
  const [endMinute, setEndMinute] = useState('00');
  const [endPeriod, setEndPeriod] = useState<'AM' | 'PM'>('AM');

  /** Fetches unavailable slots from API and Nostr, merges and sets events. */
  useEffect(() => {
    const fetchAllCalendarEvents = async () => {
      try {
        setLoading(true);

        const npub = await waitForCookie('npub');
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
              reason: booking.reason
            }));
          })(),
          // Nostr fetch
          fetchNostrCalendarEvents({
            relays: ['wss://relay.damus.io', 'wss://relay.nostr.band'],
            userPublicKey: nip19.decode(npub!).data as string
          })
        ]);

        // Combine events from both sources
        const combinedEvents = [...apiEvents, ...nostrEvents];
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

  // Fetch public holidays for the lawyer's detected country (best-effort, non-blocking).
  useEffect(() => {
    const year = new Date().getFullYear();
    const countryCode = detectUserCountry() ?? 'PH';
    fetchHolidays(year, countryCode).then(setHolidays);
  }, []);

  const fullCalendarEvents = useMemo(() => events.map(calendarEventToEvent), [events]);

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

  // Populate the 12-hour time-input fields from a Date (used to prefill from a FullCalendar selection).
  const populateTimeFields = (date: Date, setHour: (h: string) => void, setMinute: (m: string) => void, setPeriod: (p: 'AM' | 'PM') => void) => {
    const h = date.getHours();
    const period: 'AM' | 'PM' = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    setHour(String(hour12).padStart(2, '0'));
    setMinute(String(date.getMinutes()).padStart(2, '0'));
    setPeriod(period);
  };

  /** FullCalendar selection handler: prefills the modal's date/time fields from the dragged range. */
  const handleSelectSlot = (start: Date, end: Date) => {
    setSelectedDate(start);
    setIsWholeDay(false);
    populateTimeFields(start, setStartHour, setStartMinute, setStartPeriod);
    populateTimeFields(end, setEndHour, setEndMinute, setEndPeriod);
    setShowAddModal(true);
  };

  // Handle add unavailable slot
  const handleAddUnavailable = async () => {
    if (!selectedDate) return;

    let startTime: Date;
    let endTime: Date;

    if (isWholeDay) {
      // Whole day: 00:00:00 to 23:59:59
      startTime = new Date(selectedDate);
      startTime.setHours(0, 0, 0, 0);

      endTime = new Date(selectedDate);
      endTime.setHours(23, 59, 59, 999);
    } else {
      // Specific time range
      const startHour24 = convertTo24Hour(startHour, startPeriod);
      const endHour24 = convertTo24Hour(endHour, endPeriod);

      startTime = new Date(selectedDate);
      startTime.setHours(startHour24, parseInt(startMinute), 0, 0);

      endTime = new Date(selectedDate);
      endTime.setHours(endHour24, parseInt(endMinute), 0, 0);
    }

    const reason = isWholeDay ? 'All day unavailable' : 'Personal time off';

    try {
      // UTC end-to-end: send proper UTC ISO strings, no naive-local stripping.
      const { data } = await api.post<{ id: number }>('/db_api/add_unavailable_slot', {
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        reason,
        status: 'unavailable',
      });

      const newEvent: CalendarEvent = {
        id: data.id,
        client_id: null,
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        status: 'unavailable',
        reason,
      };

      setEvents([...events, newEvent]);
      setShowAddModal(false);

      // Best-effort mirror to Nostr (anonymized busy block) — never blocks the UI,
      // failures are surfaced as a non-blocking warning inside publishCalendarEvent.
      void publishCalendarEvent({ id: data.id, startTime, endTime });
      resetModalState();
    } catch (err) {
      showAlert(extractApiError(err), 'danger');
      console.error('[LawyerCalendar] Failed to add unavailable slot:', err);
    }
  };

  // Reset modal state
  const resetModalState = () => {
    setIsWholeDay(false);
    setStartHour('09');
    setStartMinute('00');
    setStartPeriod('AM');
    setEndHour('10');
    setEndMinute('00');
    setEndPeriod('AM');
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
              setSelectedDate(now);
              setShowAddModal(true);
            }}
          >
            + Mark Unavailable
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
              events={fullCalendarEvents}
              holidays={holidays}
              onSelectSlot={handleSelectSlot}
            />
          </div>
        )}

        {/* Add Availability Modal */}
        {showAddModal && (
          <div className={styles.modalOverlay} onClick={() => {
            setShowAddModal(false);
            resetModalState();
          }}>
            <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
              <h3 className={styles.modalTitle}>Mark Time as Unavailable</h3>

              <div className={styles.formGroup}>
                <label className={styles.label}>Date</label>
                <input
                  type="text"
                  className={styles.input}
                  value={selectedDate ? selectedDate.toLocaleDateString('en-US', {
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric'
                  }) : ''}
                  readOnly
                  placeholder="Select a date on the calendar"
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
                  disabled={!selectedDate}
                >
                  Mark as Unavailable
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
