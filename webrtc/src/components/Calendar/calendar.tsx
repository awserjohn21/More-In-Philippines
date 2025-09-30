import { useState } from "react";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameMonth, isSameDay, isToday, addMonths, subMonths } from "date-fns";
import styles from "./Calendar.module.css";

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

export default function Calendar() {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);

  // Generate hourly slots from 9 AM to 5 PM
  const generateHourlySlots = (date: Date, availableHours: number[] = []): TimeSlot[] => {
    const slots: TimeSlot[] = [];
    for (let hour = 9; hour <= 17; hour++) {
      const startTime12Hour = hour > 12 ? `${hour - 12}:00 PM` : hour === 12 ? '12:00 PM' : `${hour}:00 AM`;
      const endHour = hour + 1;
      const endTime12Hour = endHour > 12 ? `${endHour - 12}:00 PM` : endHour === 12 ? '12:00 PM' : `${endHour}:00 AM`;
      const timeRange = `${startTime12Hour} - ${endTime12Hour}`;
      
      slots.push({
        id: `${date.toDateString()}-${hour}`,
        hour,
        time: timeRange,
        available: availableHours.length === 0 || availableHours.includes(hour)
      });
    }
    return slots;
  };

  // Sample events with hourly time slots
  const events: Event[] = [
    {
      title: "Available Appointments",
      date: new Date(2025, 8, 26), // September 26, 2025
      slots: generateHourlySlots(new Date(2025, 8, 26), [9, 10, 14, 15, 16]) // Available at 9AM, 10AM, 2PM, 3PM, 4PM
    },
    {
      title: "Available Appointments",
      date: new Date(2025, 8, 27), // September 27, 2025
      slots: generateHourlySlots(new Date(2025, 8, 27), [11, 13, 15, 16, 17]) // Available at 11AM, 1PM, 3PM, 4PM, 5PM
    },
    {
      title: "Available Appointments",
      date: new Date(2025, 8, 30), // September 30, 2025
      slots: generateHourlySlots(new Date(2025, 8, 30), [9, 10, 11, 14, 15]) // Available at 9AM, 10AM, 11AM, 2PM, 3PM
    }
  ];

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
                      {slot.available ? 'Available' : 'Booked'}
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