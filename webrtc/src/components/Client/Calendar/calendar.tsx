import { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameMonth,
  isToday,
  addMonths,
  subMonths,
  parseISO,
  setHours,
  setMinutes,
  startOfDay,
  endOfDay,
  isBefore
} from "date-fns";
import styles from "./Calendar.module.css";
import { API_URL } from "../../../config/api";
import type { UnavailableSlotsWithNpub, UnavailableSlot } from "./NostrCalendar";
import { fetchLawyerNostrCalendarEvents } from "./NostrCalendar";
import LightningPaymentModal from "./LightningPaymentModal";

interface TimeSlot {
  id: string;
  startTime: Date;
  endTime: Date;
  display: string;
  available: boolean;
}

export default function Calendar() {
  const { lawyerId } = useParams<{ lawyerId: string }>();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string>("");
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>(
    []
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);

  // booking records
  const [myBookings, setMyBookings] = useState<any[]>([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsError, setBookingsError] = useState<string | null>(null);

  // Generate time slots for a day (8 AM to 5 PM, 1 hr slots with 30 min break)
  const generateDayTimeSlots = (date: Date): TimeSlot[] => {
    const slots: TimeSlot[] = [];
    const hours = [
      { start: 8, end: 9 },
      { start: 9, startMin: 30, end: 10, endMin: 30 },
      { start: 11, end: 12 },
      { start: 12, startMin: 30, end: 13, endMin: 30 },
      { start: 14, end: 15 },
      { start: 15, startMin: 30, end: 16, endMin: 30 },
    ];

    hours.forEach((slot, index) => {
      const startTime = setMinutes(setHours(date, slot.start), slot.startMin || 0);
      const endTime = setMinutes(setHours(date, slot.end), slot.endMin || 0);

      const formatTime = (d: Date) => {
        const h = d.getHours();
        const m = d.getMinutes();
        const period = h >= 12 ? "PM" : "AM";
        const hour12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
        return m > 0 ? `${hour12}:${m.toString().padStart(2, "0")} ${period}` : `${hour12} ${period}`;
      };

      slots.push({
        id: `slot-${index}`,
        startTime,
        endTime,
        display: `${formatTime(startTime)} - ${formatTime(endTime)}`,
        available: true,
      });
    });

    return slots;
  };

  const fetchMyBookings = async () => {
    if (!lawyerId) return;

    setBookingsLoading(true);
    setBookingsError(null);

    try {
      const response = await fetch(`${API_URL}/get_my_bookings/${lawyerId}`, {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to fetch bookings");

      const data = await response.json();

      // Filter out past bookings
      const upcoming = data.filter((b: any) => {
        const start = new Date(b.start_time);
        return start >= new Date(); // only future or ongoing
      });

      // Sort ascending by date
      upcoming.sort(
        (a: any, b: any) =>
          new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
      );

      setMyBookings(upcoming);
    } catch (err) {
      setBookingsError(err instanceof Error ? err.message : "Failed to load bookings");
    } finally {
      setBookingsLoading(false);
    }
  };

  // Check if a specific time slot is unavailable
  const isSlotUnavailable = (slotStart: Date, slotEnd: Date): boolean => {
    return unavailableSlots.some((unavailable) => {
      const unavailableStart = parseISO(unavailable.start_time);
      const unavailableEnd = parseISO(unavailable.end_time);

      // Check if the slot overlaps with any unavailable period
      return slotStart < unavailableEnd && slotEnd > unavailableStart;
    });
  };

  // Check if a whole day is unavailable
  const isDayCompletelyUnavailable = (date: Date): boolean => {
    const dayStart = startOfDay(date);
    const dayEnd = endOfDay(date);

    return unavailableSlots.some((unavailable) => {
      const unavailableStart = parseISO(unavailable.start_time);
      const unavailableEnd = parseISO(unavailable.end_time);

      // Check if unavailable slot covers the entire day
      return unavailableStart <= dayStart && unavailableEnd >= dayEnd;
    });
  };

  // Get available slots for a specific date
  const getAvailableSlotsForDate = (date: Date): TimeSlot[] => {
    if (isDayCompletelyUnavailable(date)) {
      return [];
    }

    const allSlots = generateDayTimeSlots(date);
    return allSlots.filter((slot) => !isSlotUnavailable(slot.startTime, slot.endTime));
  };

  // Get availability indicator for a date (green, yellow, red)
  const getAvailabilityIndicator = (date: Date): "green" | "yellow" | "red" => {
    if (isDayCompletelyUnavailable(date)) {
      return "red";
    }

    const availableSlots = getAvailableSlotsForDate(date);

    if (availableSlots.length === 0) {
      return "red";
    } else if (availableSlots.length <= 2) {
      return "yellow";
    } else {
      return "green";
    }
  };

  // Fetch unavailable slots from the API
  const fetchUnavailableSlots = async () => {
    if (!lawyerId) return;

    setLoading(true);
    setError(null);

    try {
      // 1. Fetch unavailable slots
      const response = await fetch(`${API_URL}/lawyer_unavailable_slots/${lawyerId}`, {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error(`Failed to fetch unavailable slots: ${response.statusText}`);
      }
      const apiSlots = (await response.json()) as UnavailableSlotsWithNpub;

      // 2. Then fetch nostr events using npub from API response
      const nostrSlots = await fetchLawyerNostrCalendarEvents({
        relays: ["wss://relay.damus.io", "wss://relay.nostr.band", "wss://nos.lol"],
        lawyerPublicKey: apiSlots.npub.npub,
        lawyerId: +lawyerId,
      });

      // Combine slots from both sources
      const combinedSlots = [...(apiSlots.slots ?? []), ...nostrSlots];
      setUnavailableSlots(combinedSlots);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch unavailable slots");
      console.error("Error fetching unavailable slots:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUnavailableSlots();
    fetchMyBookings();
  }, [lawyerId]);

  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const monthDays = eachDayOfInterval({ start: monthStart, end: monthEnd });

  // Prevent navigating to months before the current month
  const todayStartOfMonth = startOfMonth(startOfDay(new Date()));
  const canGoToPreviousMonth = monthStart.getTime() > todayStartOfMonth.getTime();

  const goToPreviousMonth = () => {
    if (!canGoToPreviousMonth) return; // block navigating to past months
    setCurrentDate(subMonths(currentDate, 1));
  };

  const goToNextMonth = () => {
    setCurrentDate(addMonths(currentDate, 1));
  };

  const handleDayClick = (day: Date) => {
    // block selecting past days
    const isPastDate = isBefore(startOfDay(day), startOfDay(new Date()));
    if (isPastDate) return;
    setSelectedDate(day);
    setSelectedTimeSlot("");
  };

  const handleTimeSlotSelect = (value: string) => {
    setSelectedTimeSlot(value);
  };

  const handleBookAppointment = () => {
    if (!lawyerId || !selectedDate || !selectedTimeSlot) return;

    // validate selected slot is still future
    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
    if (!slot) return;

    if (isBefore(slot.startTime, new Date())) {
      // do nothing if slot already passed
      alert("Cannot book a time slot that has already passed.");
      return;
    }

    setShowPaymentModal(true);
  };

  const handleCloseModal = () => {
    setShowPaymentModal(false);
  };

  const getSelectedTimeSlotDisplay = (): string => {
    if (!selectedDate) return "";
    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
    return slot?.display || "";
  };

  const getSelectedTimeSlotTimes = (): { start: Date | null; end: Date | null } => {
    if (!selectedDate) return { start: null, end: null };
    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
    return {
      start: slot?.startTime || null,
      end: slot?.endTime || null,
    };
  };

  const renderMonthView = () => {
    const daysOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

    return (
      <div className={styles.monthView}>
        <div className={styles.monthHeader}>
          <button
            onClick={goToPreviousMonth}
            className={styles.navButton}
            disabled={!canGoToPreviousMonth}
            aria-disabled={!canGoToPreviousMonth}
            title={!canGoToPreviousMonth ? "Cannot go to past months" : "Previous month"}
          >
            &#8249;
          </button>
          <h2 className={styles.monthTitle}>{format(currentDate, "MMMM yyyy")}</h2>
          <button onClick={goToNextMonth} className={styles.navButton}>
            &#8250;
          </button>
        </div>

        <div className={styles.weekDays}>
          {daysOfWeek.map((day) => (
            <div key={day} className={styles.weekDay}>
              {day}
            </div>
          ))}
        </div>

        <div className={styles.daysGrid}>
          {monthDays.map((day) => {
            const indicator = getAvailabilityIndicator(day);
            const isPastDate = isBefore(startOfDay(day), startOfDay(new Date()));
            const isOtherMonth = !isSameMonth(day, currentDate);

            return (
              <div
                key={day.toISOString()}
                className={`${styles.dayCell} ${
                  isToday(day) ? styles.today : ""
                } ${isOtherMonth ? styles.otherMonth : ""} ${isPastDate ? styles.disabledDay : ""}`}
                onClick={() => {
                  // Only allow clicking non-past dates
                  if (!isPastDate) handleDayClick(day);
                }}
              >
                <span className={styles.dayNumber}>{format(day, "d")}</span>

                {/* show availability indicator only for this month and not past dates */}
                {isSameMonth(day, currentDate) && !isPastDate && (
                  <span className={`${styles.indicator} ${styles[indicator]}`}></span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderDayView = () => {
    if (!selectedDate) return null;

    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const isCompletelyUnavailable = isDayCompletelyUnavailable(selectedDate);

    // mark options that have already passed (only for today's date)
    const now = new Date();

    return (
      <div className={styles.dayView}>
        <div className={styles.dayHeader}>
          <button
            onClick={() => {
              setSelectedDate(null);
              setSelectedTimeSlot("");
            }}
            className={styles.backButton}
          >
            &#8249; Back to Calendar
          </button>
          <h2 className={styles.dayTitle}>{format(selectedDate, "EEEE, MMMM d, yyyy")}</h2>
        </div>

        <div className={styles.slotsContainer}>
          {isCompletelyUnavailable ? (
            <div className={styles.noSlots}>
              <p>No appointment slots available for this date.</p>
              <p className={styles.noSlotsSubtext}>The lawyer is unavailable for the entire day.</p>
            </div>
          ) : availableSlots.length > 0 ? (
            <>
              <h3 className={styles.slotsTitle}>Select an Appointment Time</h3>
              <div className={styles.selectContainer}>
                <select
                  className={styles.timeSlotSelect}
                  value={selectedTimeSlot}
                  onChange={(e) => handleTimeSlotSelect(e.target.value)}
                >
                  <option value="">-- Select a time slot --</option>
                  {availableSlots.map((slot) => {
                    const slotPassed = isBefore(slot.startTime, now);
                    return (
                      <option
                        key={slot.id}
                        value={slot.id}
                        disabled={slotPassed}
                      >
                        {slot.display} {slotPassed ? " (passed)" : ""}
                      </option>
                    );
                  })}
                </select>
              </div>

              {selectedTimeSlot && (
                <div className={styles.confirmationBox}>
                  <p className={styles.confirmationText}>
                    Selected: <strong>{availableSlots.find((s) => s.id === selectedTimeSlot)?.display}</strong>
                  </p>
                  <button
                    className={styles.bookButton}
                    onClick={handleBookAppointment}
                  >
                    Book Appointment
                  </button>
                </div>
              )}

              <div className={styles.availabilityInfo}>
                <p className={styles.infoText}>
                  <strong>{availableSlots.length}</strong> time slot{availableSlots.length !== 1 ? "s" : ""} available on this date
                </p>
              </div>
            </>
          ) : (
            <div className={styles.noSlots}>
              <p>No appointment slots available for this date.</p>
              <p className={styles.noSlotsSubtext}>All time slots are currently booked or unavailable.</p>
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
            <button onClick={fetchUnavailableSlots} style={{ marginTop: "10px" }}>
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
        <div className={styles.card}>{selectedDate ? renderDayView() : renderMonthView()}</div>
      </div>

      {/* Current Bookings Section */}
      <div className={styles.container}>
        <h2 className={styles.subTitle}>My Current Bookings</h2>
        <div className={styles.card}>
          {bookingsLoading ? (
            <p>Loading your bookings...</p>
          ) : bookingsError ? (
            <p>Error loading bookings: {bookingsError}</p>
          ) : myBookings.length === 0 ? (
            <div className={styles.noSlots}>
              <p>You have no upcoming bookings.</p>
            </div>
          ) : (
            <ul className={styles.bookingsList}>
              {myBookings.map((booking) => (
                <li key={booking.id} className={styles.bookingItem}>
                  <div>
                    <strong>{format(new Date(booking.start_time), "EEEE, MMMM d, yyyy")}</strong>
                    <p className={styles.bookingTime}>
                      {format(new Date(booking.start_time), "h:mm a")} – {format(new Date(booking.end_time), "h:mm a")}
                    </p>
                  </div>
                  <span className={`${styles.statusTag} ${styles[booking.status]}`}>
                    {booking.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Lightning Payment Modal */}
      {lawyerId && (
        <LightningPaymentModal
          isOpen={showPaymentModal}
          onClose={handleCloseModal}
          lawyerId={lawyerId}
          selectedDate={selectedDate}
          selectedTimeSlot={selectedTimeSlot}
          timeSlotDisplay={getSelectedTimeSlotDisplay()}
          slotStartTime={getSelectedTimeSlotTimes().start}
          slotEndTime={getSelectedTimeSlotTimes().end}
        />
      )}
    </div>
  );
}
