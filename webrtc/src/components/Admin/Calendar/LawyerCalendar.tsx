import React, { useState, useEffect } from 'react';
import { API_URL } from "../../../config/api";
import styles from './LawyerCalendar.module.css';
import { get } from 'http';

interface BookingResponse {
  id: number;
  lawyer_id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: 'booked' | 'unavailable';
  reason: string | null;
}

interface CalendarEvent {
  id: number;
  lawyer_id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: 'booked' | 'unavailable';
  reason: string | null;
}

const LawyerCalendar: React.FC = () => {
  const [currentDate, setCurrentDate] = useState(new Date(2025, 9, 15)); // October 2025
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTime, setSelectedTime] = useState('09:00');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(new Date());

  // Fetch unavailable slots from the database
  useEffect(() => {
    const fetchUnavailableSlots = async () => {
      try {
        setLoading(true);
        // TODO: Replace 24 with actual lawyer_id from context/props
        const response = await fetch(`${API_URL}/lawyer_unavailable_slots`, {
          method: 'GET',
          credentials: 'include'
        });
        
        if (!response.ok) {
          throw new Error('Failed to fetch unavailable slots');
        }

        const bookings: BookingResponse[] = await response.json();
        
        // Transform BookingResponse to CalendarEvent
        const calendarEvents: CalendarEvent[] = bookings.map(booking => ({
          id: booking.id,
          lawyer_id: booking.lawyer_id,
          client_id: booking.client_id,
          start_time: booking.start_time,
          end_time: booking.end_time,
          status: booking.status,
          reason: booking.reason
        }));
        
        setEvents(calendarEvents);
      } catch (error) {
        console.error('Error fetching unavailable slots:', error);
        setEvents([]);
      } finally {
        setLoading(false);
      }
    };

    fetchUnavailableSlots();
  }, []);

  // Generate hourly time slots from 6 AM to 10 PM
  const timeSlots = Array.from({ length: 17 }, (_, i) => {
    const hour = i + 6; // Start from 6 AM
    return `${hour.toString().padStart(2, '0')}:00`;
  });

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

  // Handle add unavailable slot
  const handleAddUnavailable = () => {
    if (!selectedDate) return;

    const [hours, minutes] = selectedTime.split(':').map(Number);
    const startTime = new Date(selectedDate);
    startTime.setHours(hours, minutes, 0, 0);
    
    const endTime = new Date(startTime);
    endTime.setHours(hours + 1, minutes, 0, 0);

    const newEvent: CalendarEvent = {
      id: events.length + 1,
      lawyer_id: 24, // TODO: Replace with actual lawyer_id from context/props
      client_id: null,
      start_time: startTime.toISOString(),
      end_time: endTime.toISOString(),
      status: 'unavailable',
      reason: 'Personal time off' // You might want to add a reason input field
    };

    setEvents([...events, newEvent]);
    setShowAddModal(false);
    setSelectedTime('09:00');
    setShowDatePicker(false);
    setShowTimePicker(false);
  };

  // Handle date selection from custom picker
  const handleDateSelect = (day: number) => {
    const date = new Date(pickerMonth.getFullYear(), pickerMonth.getMonth(), day);
    setSelectedDate(date);
    setShowDatePicker(false);
  };

  // Handle time selection
  const handleTimeSelect = (time: string) => {
    setSelectedTime(time);
    setShowTimePicker(false);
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
          <div className={styles.dayNumber}>{day}</div>
          <div className={styles.eventsList}>
            {dayEvents.map(event => (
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
            <div style={{ padding: '2rem', textAlign: 'center' }}>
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
            setShowDatePicker(false);
            setShowTimePicker(false);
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
                      setShowTimePicker(false);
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

              <div className={styles.formGroup}>
                <label className={styles.label}>Time (1-hour slot)</label>
                <div className={styles.pickerContainer}>
                  <input
                    type="text"
                    className={styles.input}
                    value={selectedTime ? new Date(`2000-01-01T${selectedTime}`).toLocaleTimeString('en-US', {
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true
                    }) : ''}
                    onClick={() => {
                      setShowTimePicker(!showTimePicker);
                      setShowDatePicker(false);
                    }}
                    readOnly
                    placeholder="Click to select time"
                  />
                  
                  {showTimePicker && (
                    <div className={styles.timePickerDropdown}>
                      <div className={styles.timePickerList}>
                        {timeSlots.map(time => {
                          const displayTime = new Date(`2000-01-01T${time}`).toLocaleTimeString('en-US', {
                            hour: 'numeric',
                            minute: '2-digit',
                            hour12: true
                          });
                          return (
                            <div
                              key={time}
                              className={`${styles.timeSlot} ${time === selectedTime ? styles.timeSlotSelected : ''}`}
                              onClick={() => handleTimeSelect(time)}
                            >
                              {displayTime}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className={styles.modalActions}>
                <button 
                  className={styles.cancelButton}
                  onClick={() => {
                    setShowAddModal(false);
                    setShowDatePicker(false);
                    setShowTimePicker(false);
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
