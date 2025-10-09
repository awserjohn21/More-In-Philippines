import { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameMonth, isSameDay, isToday, addMonths, subMonths, parseISO } from "date-fns";
import styles from "./Calendar.module.css";
import { API_URL } from "../../config/api";

interface TimeSlot {
  id: string;
  hour: number;
  time: string;
  available: boolean;
}

interface Event {
  title: string;
  date: Date;
  slots: TimeSlot[];
}

interface BookingResponse {
  id: number;
  lawyer_id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: string;
}

export default function Calendar() {
  const { lawyerId } = useParams<{ lawyerId: string }>();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Generate hourly slots from 9 AM to 5 PM
  const generateHourlySlots = (date: Date, availableBookings: BookingResponse[] = []): TimeSlot[] => {
    const slots: TimeSlot[] = [];
    for (let hour = 9; hour <= 17; hour++) {
      const startTime12Hour = hour > 12 ? `${hour - 12}:00 PM` : hour === 12 ? '12:00 PM' : `${hour}:00 AM`;
      const endHour = hour + 1;
      const endTime12Hour = endHour > 12 ? `${endHour - 12}:00 PM` : endHour === 12 ? '12:00 PM' : `${endHour}:00 AM`;
      const timeRange = `${startTime12Hour} - ${endTime12Hour}`;
      
      // Check if this hour has an available booking
      const hasAvailableBooking = availableBookings.some(booking => {
        const startTime = parseISO(booking.start_time);
        const bookingHour = startTime.getHours();
        return bookingHour === hour && booking.status === 'available';
      });
      
      slots.push({
        id: `${date.toDateString()}-${hour}`,
        hour,
        time: timeRange,
        available: hasAvailableBooking
      });
    }
    return slots;
  };

  // Fetch bookings from the API
  const fetchBookings = async () => {
    if (!lawyerId) return;
    
    setLoading(true);
    setError(null);
    
    try {
      const response = await fetch(`${API_URL}/bookings/${lawyerId}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch bookings: ${response.statusText}`);
      }
      
      const bookings: BookingResponse[] = await response.json();
      
      // Group bookings by date
      const eventsByDate: { [key: string]: BookingResponse[] } = {};
      
      bookings.forEach(booking => {
        const startTime = parseISO(booking.start_time);
        const dateKey = startTime.toDateString();
        
        if (!eventsByDate[dateKey]) {
          eventsByDate[dateKey] = [];
        }
        eventsByDate[dateKey].push(booking);
      });
      
      // Convert to events format
      const newEvents: Event[] = Object.entries(eventsByDate).map(([dateKey, dayBookings]) => ({
        title: "Available Appointments",
        date: new Date(dateKey),
        slots: generateHourlySlots(new Date(dateKey), dayBookings)
      }));
      
      setEvents(newEvents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch bookings');
      console.error('Error fetching bookings:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBookings();
  }, [lawyerId]);

  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const monthDays = eachDayOfInterval({ start: monthStart, end: monthEnd });

  const goToPreviousMonth = () => {
    setCurrentDate(subMonths(currentDate, 1));
  };

  const goToNextMonth = () => {
    setCurrentDate(addMonths(currentDate, 1));
  };

  const handleDayClick = (day: Date) => {
    setSelectedDate(day);
  };

  const getEventForDate = (date: Date) => {
    return events.find(event => isSameDay(event.date, date));
  };

  const renderMonthView = () => {
    const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    
    return (
      <div className={styles.monthView}>
        <div className={styles.monthHeader}>
          <button onClick={goToPreviousMonth} className={styles.navButton}>
            &#8249;
          </button>
          <h2 className={styles.monthTitle}>
            {format(currentDate, 'MMMM yyyy')}
          </h2>
          <button onClick={goToNextMonth} className={styles.navButton}>
            &#8250;
          </button>
        </div>
        
        <div className={styles.weekDays}>
          {daysOfWeek.map(day => (
            <div key={day} className={styles.weekDay}>
              {day}
            </div>
          ))}
        </div>
        
        <div className={styles.daysGrid}>
          {monthDays.map(day => {
            const hasEvent = getEventForDate(day);
            return (
              <div
                key={day.toISOString()}
                className={`${styles.dayCell} ${
                  isToday(day) ? styles.today : ''
                } ${!isSameMonth(day, currentDate) ? styles.otherMonth : ''} ${
                  hasEvent ? styles.hasEvent : ''
                }`}
                onClick={() => handleDayClick(day)}
              >
                <span className={styles.dayNumber}>
                  {format(day, 'd')}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderDayView = () => {
    if (!selectedDate) return null;
    
    const event = getEventForDate(selectedDate);
    
    return (
      <div className={styles.dayView}>
        <div className={styles.dayHeader}>
          <button 
            onClick={() => setSelectedDate(null)} 
            className={styles.backButton}
          >
            &#8249; Back to Calendar
          </button>
          <h2 className={styles.dayTitle}>
            {format(selectedDate, 'EEEE, MMMM d, yyyy')}
          </h2>
        </div>
        
        <div className={styles.slotsContainer}>
          {event && event.slots.length > 0 ? (
            <>
              <h3 className={styles.slotsTitle}>Available Appointment Slots</h3>
              <div className={styles.slotsList}>
                {event.slots.map(slot => (
                  <div
                    key={slot.id}
                    className={`${styles.slot} ${
                      slot.available ? styles.available : styles.unavailable
                    }`}
                    onClick={() => slot.available && console.log(`Selected slot: ${slot.time}`)}
                  >
                    <div className={styles.slotTime}>{slot.time}</div>
                    <div className={styles.slotStatus}>
                      {slot.available ? 'Available' : 'Unavailable'}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className={styles.noSlots}>
              <p>No appointment slots available for this date.</p>
            </div>
          )}
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className={styles.wrapper}>
        <div className={styles.container}>
          <h1 className={styles.title}>Calendar</h1>
          <div className={styles.card}>
            <p>Loading appointments...</p>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.wrapper}>
        <div className={styles.container}>
          <h1 className={styles.title}>Calendar</h1>
          <div className={styles.card}>
            <p>Error: {error}</p>
            <button onClick={fetchBookings} style={{ marginTop: '10px' }}>
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <h1 className={styles.title}>Calendar</h1>
        <div className={styles.card}>
          {selectedDate ? renderDayView() : renderMonthView()}
        </div>
      </div>
    </div>
  );
}