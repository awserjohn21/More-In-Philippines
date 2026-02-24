import React, { useState, useEffect } from 'react';
import { API_URL } from "../../../config/api";
import styles from './LawyerCalendar.module.css';
import { start } from 'repl';
import { type CalendarEvent, fetchNostrCalendarEvents, waitForCookie } from './NostrCalendar';
import { nip19 } from 'nostr-tools';

interface BookingResponse {
  id: number;
  // lawyer_id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: 'booked' | 'unavailable';
  reason: string | null;
}

// interface CalendarEvent {
//   id: number;
//   // lawyer_id: number;
//   client_id: number | null;
//   start_time: string;
//   end_time: string;
//   status: 'booked' | 'unavailable';
//   reason: string | null;
// }

/** Admin calendar: unavailable slots from API + Nostr, add/delete slots, date picker, whole-day toggle. */
const LawyerCalendar: React.FC = () => {
  const [currentDate, setCurrentDate] = useState(new Date()); 
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(new Date());
  const [isWholeDay, setIsWholeDay] = useState(false);
  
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
          const response = await fetch(`${API_URL}/lawyer_unavailable_slots`, {
            method: 'GET',
            credentials: 'include'
          });
          
          if (!response.ok) {
            throw new Error('Failed to fetch unavailable slots');
          }
          const bookings: BookingResponse[] = await response.json();
          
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
      
    } catch (error) {
      console.error('Error fetching calendar events:', error);
      setEvents([]);
    } finally {
      setLoading(false);
    }
  };
  
  fetchAllCalendarEvents();
}, []);

  // Check if an event represents a whole day
  const isWholeDayEvent = (event: CalendarEvent): boolean => {
    const start = new Date(event.start_time);
    const end = new Date(event.end_time);
    
    // Check if start is at 00:00:00 and end is at 23:59:59
    return (
      start.getHours() === 0 && 
      start.getMinutes() === 0 && 
      start.getSeconds() === 0 &&
      end.getHours() === 23 && 
      end.getMinutes() === 59 && 
      end.getSeconds() === 59
    );
  };

  const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  // Get the first day of the month
  const getFirstDayOfMonth = (date: Date) => {
    return new Date(date.getFullYear(), date.getMonth(), 1).getDay();
  };

  // Get the number of days in the month
  const getDaysInMonth = (date: Date) => {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  };

  // Navigate to previous month
  const previousMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
  };

  // Navigate to next month
  const nextMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
  };

  // Get events for a specific day
  const getEventsForDay = (day: number) => {
    return events.filter(event => {
      const eventDate = new Date(event.start_time);
      return (
        eventDate.getDate() === day &&
        eventDate.getMonth() === currentDate.getMonth() &&
        eventDate.getFullYear() === currentDate.getFullYear()
      );
    });
  };

  // Format time from timestamp
  const formatTime = (timestamp: string) => {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('en-US', { 
      hour: '2-digit', 
      minute: '2-digit',
      hour12: true 
    });
  };

  // Handle day click
  const handleDayClick = (day: number) => {
    const date = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
    setSelectedDate(date);
    setShowAddModal(true);
  };

  function toLocalISOString(date: Date) {
    const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return localDate.toISOString().slice(0, -1); // remove 'Z'
  }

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

    const newEvent: CalendarEvent = {
      id: events.length + 1,
      client_id: null,
      start_time: startTime.toISOString(),
      end_time: endTime.toISOString(),
      status: 'unavailable',
      reason: isWholeDay ? 'All day unavailable' : 'Personal time off'
    };

    // send to backend using post request
    const response = await fetch(`${API_URL}/add_unavailable_slot`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        {
          start_time: toLocalISOString(startTime),
          end_time: toLocalISOString(endTime),
          reason: newEvent.reason,
          status: newEvent.status
        }
      ),
    });

    if (!response.ok) {
      console.error('Failed to add unavailable slot:', response.statusText);
      return;
    }

    setEvents([...events, newEvent]);
    setShowAddModal(false);
    resetModalState();
  };

  // Reset modal state
  const resetModalState = () => {
    setShowDatePicker(false);
    setIsWholeDay(false);
    setStartHour('09');
    setStartMinute('00');
    setStartPeriod('AM');
    setEndHour('10');
    setEndMinute('00');
    setEndPeriod('AM');
  };

  // Note: hour/minute inputs set state directly to allow empty values; validation
  // is handled inline on change/blur for each input.

  // Handle date selection from custom picker
  const handleDateSelect = (day: number) => {
    const date = new Date(pickerMonth.getFullYear(), pickerMonth.getMonth(), day);
    setSelectedDate(date);
    setShowDatePicker(false);
  };

  // Render date picker calendar
  const renderDatePicker = () => {
    const firstDay = new Date(pickerMonth.getFullYear(), pickerMonth.getMonth(), 1).getDay();
    const daysInMonth = new Date(pickerMonth.getFullYear(), pickerMonth.getMonth() + 1, 0).getDate();
    const days = [];

    // Empty cells before first day
    for (let i = 0; i < firstDay; i++) {
      days.push(<div key={`empty-${i}`} className={styles.pickerDayEmpty}></div>);
    }

    // Actual days
    const today = new Date();
    for (let day = 1; day <= daysInMonth; day++) {
      const isSelected = selectedDate && 
        selectedDate.getDate() === day &&
        selectedDate.getMonth() === pickerMonth.getMonth() &&
        selectedDate.getFullYear() === pickerMonth.getFullYear();
      
      const isPast = new Date(pickerMonth.getFullYear(), pickerMonth.getMonth(), day) < new Date(today.getFullYear(), today.getMonth(), today.getDate());

      days.push(
        <div
          key={day}
          className={`${styles.pickerDay} ${isSelected ? styles.pickerDaySelected : ''} ${isPast ? styles.pickerDayPast : ''}`}
          onClick={() => !isPast && handleDateSelect(day)}
        >
          {day}
        </div>
      );
    }

    return days;
  };

  // Render calendar days
  const renderCalendarDays = () => {
    const firstDay = getFirstDayOfMonth(currentDate);
    const daysInMonth = getDaysInMonth(currentDate);
    const days = [];

    // Empty cells for days before the first day of the month
    for (let i = 0; i < firstDay; i++) {
      days.push(<div key={`empty-${i}`} className={styles.dayCell + ' ' + styles.emptyDay}></div>);
    }

    // Cells for each day of the month
    for (let day = 1; day <= daysInMonth; day++) {
      const dayEvents = getEventsForDay(day);
      const wholeDayEvent = dayEvents.find(e => isWholeDayEvent(e));
      const regularEvents = dayEvents.filter(e => !isWholeDayEvent(e));
      
      const isToday = 
        day === new Date().getDate() &&
        currentDate.getMonth() === new Date().getMonth() &&
        currentDate.getFullYear() === new Date().getFullYear();

      days.push(
        <div 
          key={day} 
          className={`${styles.dayCell} ${isToday ? styles.today : ''}`}
          onClick={() => handleDayClick(day)}
        >
          {/* Whole-day unavailable overlay */}
          {wholeDayEvent && (
            <div className={styles.allDayOverlay} />
          )}
          
          <div className={`${styles.dayNumber} ${wholeDayEvent ? styles.allDayNumber : ''}`}>
            {day}
          </div>
          
          <div className={styles.eventsList}>
            {/* Show whole-day event with special styling */}
            {wholeDayEvent && (
              <div 
                className={`${styles.eventTag} ${styles.unavailable} ${styles.allDayEventTag}`}
                title={`All Day Unavailable${wholeDayEvent.reason ? ` - ${wholeDayEvent.reason}` : ''}`}
              >
                <div className={styles.allDayEventTitle}>
                  ALL DAY
                </div>
                <div className={styles.allDayEventReason}>
                  {wholeDayEvent.reason || 'Unavailable'}
                </div>
              </div>
            )}
            
            {/* Show regular events */}
            {regularEvents.map(event => (
              <div 
                key={event.id} 
                className={`${styles.eventTag} ${
                  event.status === 'booked' ? styles.booked : styles.unavailable
                }`}
                title={`${event.status}${event.reason ? ` - ${event.reason}` : ''} (${formatTime(event.start_time)} - ${formatTime(event.end_time)})`}
              >
                <span className={styles.eventTime}>{formatTime(event.start_time)}</span>
                <span className={styles.eventStatus}>
                  {event.status === 'booked' ? 'Booked' : event.reason || 'Unavailable'}
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    return days;
  };

  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>My Calendar</h1>
          <button 
            className={styles.addButton}
            onClick={() => {
              setSelectedDate(new Date());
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
            <div className={styles.calendarHeader}>
              <button className={styles.navButton} onClick={previousMonth}>
                ←
              </button>
              <h2 className={styles.monthTitle}>
                {monthNames[currentDate.getMonth()]} {currentDate.getFullYear()}
              </h2>
              <button className={styles.navButton} onClick={nextMonth}>
                →
              </button>
            </div>

            <div className={styles.calendar}>
              <div className={styles.weekDays}>
                {daysOfWeek.map(day => (
                  <div key={day} className={styles.weekDay}>
                    {day}
                  </div>
                ))}
              </div>
              <div className={styles.daysGrid}>
                {renderCalendarDays()}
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
              <h3 className={styles.modalTitle}>Mark Time as Unavailable</h3>
              
              <div className={styles.formGroup}>
                <label className={styles.label}>Date</label>
                <div className={styles.pickerContainer}>
                  <input
                    type="text"
                    className={styles.input}
                    value={selectedDate ? selectedDate.toLocaleDateString('en-US', { 
                      year: 'numeric', 
                      month: 'long', 
                      day: 'numeric' 
                    }) : ''}
                    onClick={() => {
                      setShowDatePicker(!showDatePicker);
                      setPickerMonth(selectedDate || new Date());
                    }}
                    readOnly
                    placeholder="Click to select date"
                  />
                  
                  {showDatePicker && (
                    <div className={styles.datePickerDropdown}>
                      <div className={styles.datePickerHeader}>
                        <button
                          className={styles.pickerNavButton}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPickerMonth(new Date(pickerMonth.getFullYear(), pickerMonth.getMonth() - 1, 1));
                          }}
                        >
                          ←
                        </button>
                        <span className={styles.pickerMonthTitle}>
                          {monthNames[pickerMonth.getMonth()]} {pickerMonth.getFullYear()}
                        </span>
                        <button
                          className={styles.pickerNavButton}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPickerMonth(new Date(pickerMonth.getFullYear(), pickerMonth.getMonth() + 1, 1));
                          }}
                        >
                          →
                        </button>
                      </div>
                      <div className={styles.datePickerWeekDays}>
                        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day => (
                          <div key={day} className={styles.pickerWeekDay}>{day}</div>
                        ))}
                      </div>
                      <div className={styles.datePickerGrid}>
                        {renderDatePicker()}
                      </div>
                    </div>
                  )}
                </div>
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
                          // Allow empty string so Backspace works
                          setStartHour(val === "" ? "" : val);
                          console.log("Start Hour set to:", val);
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
                          // Allow empty string so Backspace works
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
                          // Allow empty string so Backspace works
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
                          // Allow empty string so Backspace works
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
          <div className={styles.legendItem}>
            <div className={styles.allDayLegendColor}></div>
            <span>Unavailable (All Day)</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LawyerCalendar;