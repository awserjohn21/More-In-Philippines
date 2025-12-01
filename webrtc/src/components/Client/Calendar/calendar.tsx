import { useState, useEffect, useCallback } from "react";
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
import { sendNip17DM } from "../../Utils/senddm";

// Relay list centralized
const RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.nostr.band",
  "wss://nos.lol",
];

interface TimeSlot {
  id: string;
  startTime: Date;
  endTime: Date;
  display: string;
  available: boolean;
}

export default function Calendar() {
  const { lawyerId } = useParams<{ lawyerId: string }>();

  // -- UI state
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string>("");
  const [customDM, setCustomDM] = useState("");

  // -- data state
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>([]);
  const [lawyerNpub, setLawyerNpub] = useState<string | null>(null);
  const [myBookings, setMyBookings] = useState<any[]>([]);

  // -- loading / error
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsError, setBookingsError] = useState<string | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);

  // ---------------------- helpers ----------------------
  // Generate time slots for a date; IDs include date to keep them unique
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
      const startTime = setMinutes(setHours(new Date(date), slot.start), slot.startMin || 0);
      const endTime = setMinutes(setHours(new Date(date), slot.end), slot.endMin || 0);

      const formatTime = (d: Date) => {
        const h = d.getHours();
        const m = d.getMinutes();
        const period = h >= 12 ? "PM" : "AM";
        const hour12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
        return m > 0 ? `${hour12}:${m.toString().padStart(2, "0")} ${period}` : `${hour12} ${period}`;
      };

      slots.push({
        id: `slot-${format(date, "yyyyMMdd")}-${index}`,
        startTime,
        endTime,
        display: `${formatTime(startTime)} - ${formatTime(endTime)}`,
        available: true,
      });
    });

    return slots;
  };

  // Check if a specific time slot overlaps unavailable slots
  const isSlotUnavailable = (slotStart: Date, slotEnd: Date): boolean => {
    return unavailableSlots.some((unavailable) => {
      const unavailableStart = parseISO(unavailable.start_time);
      const unavailableEnd = parseISO(unavailable.end_time);
      return slotStart < unavailableEnd && slotEnd > unavailableStart;
    });
  };

  const isDayCompletelyUnavailable = (date: Date): boolean => {
    const dayStart = startOfDay(date);
    const dayEnd = endOfDay(date);

    return unavailableSlots.some((unavailable) => {
      const unavailableStart = parseISO(unavailable.start_time);
      const unavailableEnd = parseISO(unavailable.end_time);
      return unavailableStart <= dayStart && unavailableEnd >= dayEnd;
    });
  };

  const getAvailableSlotsForDate = (date: Date): TimeSlot[] => {
    if (isDayCompletelyUnavailable(date)) return [];
    const allSlots = generateDayTimeSlots(date);
    return allSlots.filter((slot) => !isSlotUnavailable(slot.startTime, slot.endTime));
  };

  const getAvailabilityIndicator = (date: Date): "green" | "yellow" | "red" => {
    if (isDayCompletelyUnavailable(date)) return "red";
    const availableSlots = getAvailableSlotsForDate(date);
    if (availableSlots.length === 0) return "red";
    if (availableSlots.length <= 2) return "yellow";
    return "green";
  };

  // ---------------------- fetchers ----------------------
  const fetchUnavailableSlots = useCallback(async () => {
    if (!lawyerId) return;

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`${API_URL}/lawyer_unavailable_slots/${lawyerId}`, {
        method: "GET",
        credentials: "include",
      });

      if (!response.ok) throw new Error(`Failed to fetch unavailable slots: ${response.statusText}`);

      const apiSlots = (await response.json()) as UnavailableSlotsWithNpub;

      // fetch nostr events using npub if available
      const nostrSlots = await fetchLawyerNostrCalendarEvents({
        relays: RELAYS,
        lawyerPublicKey: apiSlots.npub?.npub,
        lawyerId: +lawyerId,
      }).catch((e) => {
        // don't fail the whole flow if nostr fetch fails
        console.warn("fetchLawyerNostrCalendarEvents failed", e);
        return [] as UnavailableSlot[];
      });

      if (apiSlots.npub?.npub) setLawyerNpub(apiSlots.npub.npub);

      const combinedSlots = [...(apiSlots.slots ?? []), ...nostrSlots];
      setUnavailableSlots(combinedSlots);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch unavailable slots");
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [lawyerId]);

  const fetchMyBookings = useCallback(async () => {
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

      const upcoming = (data || []).filter((b: any) => new Date(b.start_time) >= new Date());

      upcoming.sort((a: any, b: any) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());

      setMyBookings(upcoming);
    } catch (err) {
      setBookingsError(err instanceof Error ? err.message : "Failed to load bookings");
      console.error(err);
    } finally {
      setBookingsLoading(false);
    }
  }, [lawyerId]);

  useEffect(() => {
    fetchUnavailableSlots();
    fetchMyBookings();
  }, [fetchUnavailableSlots, fetchMyBookings]);

  // ---------------------- navigation ----------------------
  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const monthDays = eachDayOfInterval({ start: monthStart, end: monthEnd });

  const todayStartOfMonth = startOfMonth(startOfDay(new Date()));
  const canGoToPreviousMonth = monthStart.getTime() > todayStartOfMonth.getTime();

  const goToPreviousMonth = () => {
    if (!canGoToPreviousMonth) return;
    setCurrentDate((d) => subMonths(d, 1));
  };
  const goToNextMonth = () => setCurrentDate((d) => addMonths(d, 1));

  // ---------------------- handlers ----------------------
  const handleDayClick = (day: Date) => {
    const isPastDate = isBefore(startOfDay(day), startOfDay(new Date()));
    if (isPastDate) return;
    setSelectedDate(day);
    setSelectedTimeSlot("");
  };

  const handleTimeSlotSelect = (value: string) => setSelectedTimeSlot(value);

  const handleBookAppointment = async () => {
    if (!lawyerId || !selectedDate || !selectedTimeSlot) return;

    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
    if (!slot) return;

    if (isBefore(slot.startTime, new Date())) {
      alert("Cannot book a time slot that has already passed.");
      return;
    }

    // use accountInfo in localStorage (consistent key)
    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const userNsec = accountInfo.nsec;

    if (!userNsec) {
      alert("You must log in using your Nostr private key first.");
      return;
    }

    if (!lawyerNpub) {
      console.error("Lawyer npub not loaded.");
      return;
    }

    try {
      await sendNip17DM({
        relays: RELAYS,
        senderNsec: userNsec,
        recipientNpub: lawyerNpub,
        message: `New appointment request:
Date: ${format(selectedDate, "MMMM d, yyyy")}
Time: ${slot.display}`,
      });

      setShowPaymentModal(true);
    } catch (err) {
      console.error("Failed to send NIP-17 DM:", err);
      alert("Failed to send appointment request. Check console for details.");
    }
  };

  const handleSendCustomDM = async () => {
    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const userNsec = accountInfo.nsec;

    if (!userNsec) {
      alert("You must log in first using Nostr private key");
      return;
    }

    if (!lawyerNpub) {
      alert("Lawyer npub not loaded yet.");
      return;
    }

    if (!customDM.trim()) {
      alert("Message cannot be empty!");
      return;
    }

    try {
      await sendNip17DM({
        relays: RELAYS,
        senderNsec: userNsec,
        recipientNpub: lawyerNpub,
        message: customDM.trim(),
      });

      alert("Custom DM sent!");
      setCustomDM("");
    } catch (err) {
      console.error(err);
      alert("Failed to send custom DM.");
    }
  };

  const handleCloseModal = () => setShowPaymentModal(false);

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
    return { start: slot?.startTime || null, end: slot?.endTime || null };
  };

  // ---------------------- render helpers ----------------------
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
                className={`${styles.dayCell} ${isToday(day) ? styles.today : ""} ${isOtherMonth ? styles.otherMonth : ""} ${isPastDate ? styles.disabledDay : ""}`}
                onClick={() => {
                  if (!isPastDate) handleDayClick(day);
                }}
              >
                <span className={styles.dayNumber}>{format(day, "d")}</span>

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
                <select className={styles.timeSlotSelect} value={selectedTimeSlot} onChange={(e) => handleTimeSlotSelect(e.target.value)}>
                  <option value="">-- Select a time slot --</option>
                  {availableSlots.map((slot) => {
                    const slotPassed = isBefore(slot.startTime, now);
                    return (
                      <option key={slot.id} value={slot.id} disabled={slotPassed}>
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
                  <button className={styles.bookButton} onClick={handleBookAppointment}>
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

        {lawyerNpub && (
          <div style={{ margin: "20px 0", padding: "15px", border: "1px solid #ccc", borderRadius: "8px" }}>
            <p>
              <strong>LAWYER'S NPUB:</strong>
            </p>
            <p style={{ wordBreak: "break-all", background: "#eee", padding: "10px", borderRadius: "6px" }}>{lawyerNpub}</p>

            <div style={{ marginTop: "20px" }}>
              <p>
                <strong>Send Custom Encrypted Message</strong>
              </p>

              <textarea
                value={customDM}
                onChange={(e) => setCustomDM(e.target.value)}
                placeholder="Type your message here..."
                style={{ width: "100%", minHeight: "80px", padding: "10px", borderRadius: "6px", border: "1px solid #ccc", resize: "vertical", background: "#fff" }}
              />

              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button
                  onClick={handleSendCustomDM}
                  style={{ padding: "10px 15px", background: "#2563eb", color: "white", border: "none", borderRadius: "6px", cursor: "pointer" }}
                >
                  Send
                </button>
                <button
                  onClick={() => setCustomDM("")}
                  style={{ padding: "10px 15px", background: "#e5e7eb", color: "#111", border: "none", borderRadius: "6px", cursor: "pointer" }}
                >
                  Clear
                </button>
              </div>
            </div>
          </div>
        )}

        <div className={styles.card}>{selectedDate ? renderDayView() : renderMonthView()}</div>
      </div>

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
                  <span className={`${styles.statusTag} ${styles[booking.status]}`}>{booking.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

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

