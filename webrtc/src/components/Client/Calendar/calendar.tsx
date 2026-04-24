// calender.tsx
import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useLocation } from "react-router-dom";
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
  ,
  getISODay
} from "date-fns";
import axios from "axios";
import api from "../../Utils/apiClient";
import styles from "./Calendar.module.css";
import type { UnavailableSlotsWithNpub, UnavailableSlot } from "./NostrCalendar";
import { fetchLawyerNostrCalendarEvents } from "./NostrCalendar";
import LightningPaymentModal from "./LightningPaymentModal";
import { sendNip04DM } from "../../Utils/senddm";
import { subscribeToNip04DMs, fetchHistoricalDMs } from "../../Utils/receivedm";
import { nip19 } from "nostr-tools";
import OnchainPaymentModal from './OnchainPaymentModal';
import { showAlert } from "../../Utils/AlertContext";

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

interface ChatMessage {
  id: string;
  content: string;
  timestamp: number;
  isMe: boolean;
}

interface TimeSlot {
  id: string;
  startTime: Date;
  endTime: Date;
  display: string;
  available: boolean;
}

interface ChatMessage {
  id: string;
  content: string;
  timestamp: number;
  isMe: boolean;
}

interface OnchainPaymentSuccessData {
  incoming_txid: string;        // Transaction from user to platform
  forward_txid: string | null;  // Transaction from platform to lawyer (THE IMPORTANT ONE!)
  amount_sats: number;
  confirmations: number;
}

export default function Calendar() {
  const { state } = useLocation();
  const lawyer = state?.lawyer ?? { name: "Unknown", image: "", about: "", npub: "" };
  const { lawyerId } = useParams<{ lawyerId: string }>();
  const [showLawyerDetails, setShowLawyerDetails] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const chatMessagesRef = useRef<HTMLDivElement>(null);

  // -- UI state
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string>("");
  const [customDM, setCustomDM] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isProBonoOpen, setIsProBonoOpen] = useState(false);
  const [declarationFile, setDeclarationFile] = useState<File | null>(null);
  const [indigencyFile, setIndigencyFile] = useState<File | null>(null);

  // -- data state
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>([]);
  const [lawyerNpub, setLawyerNpub] = useState<string | null>(null);
  const [myBookings, setMyBookings] = useState<any[]>([]);

  // -- loading / error
  /** Loading state for fetching unavailable slots. */
  const [loading, setLoading] = useState(false);
  /** Error message if slot fetching fails. */
  const [error, setError] = useState<string | null>(null);
  /** Loading state for fetching user's own bookings. */
  const [bookingsLoading, setBookingsLoading] = useState(false);
  /** Error message if booking fetching fails. */
  const [bookingsError, setBookingsError] = useState<string | null>(null);
  /** State for the payment modal visibility. */
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  /** Loading state for chat message history. */
  const [loadingMessages, setLoadingMessages] = useState(false);

  // -- onchain state
  const [showOnchainModal, setShowOnchainModal] = useState(false);

  // ---------------------- helpers ----------------------
  /** Builds list of time slots for the given date (fixed hourly/half-hour blocks). */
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

  /** Returns true if the slot overlaps any unavailable or booked slot. */
  const isSlotUnavailable = (slotStart: Date, slotEnd: Date): boolean => {
    return unavailableSlots.some((unavailable) => {
      const unavailableStart = parseISO(unavailable.start_time);
      const unavailableEnd = parseISO(unavailable.end_time);
      return slotStart < unavailableEnd && slotEnd > unavailableStart;
    });
  };

  /** True if every slot on the date is unavailable. */
  const isDayCompletelyUnavailable = (date: Date): boolean => {
    const dayStart = startOfDay(date);
    const dayEnd = endOfDay(date);

    return unavailableSlots.some((unavailable) => {
      const unavailableStart = parseISO(unavailable.start_time);
      const unavailableEnd = parseISO(unavailable.end_time);
      return unavailableStart <= dayStart && unavailableEnd >= dayEnd;
    });
  };

  /** Filters day slots to those not unavailable. */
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

  // ---------------------- Chat functions ----------------------
  const scrollToBottom = () => {
    if (chatMessagesRef.current) {
      chatMessagesRef.current.scrollTop = chatMessagesRef.current.scrollHeight;
    }
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Load historical messages and subscribe to new ones
  useEffect(() => {
    if (!chatOpen || !lawyerNpub) return;

    let isMounted = true; // prevent state update if component unmounts
    setMessages([]);       // clear old messages immediately

    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const userNsec = accountInfo.nsec;
    if (!userNsec) return;

    let unsubscribe: (() => void) | undefined;

    const initChat = async () => {
      try {
        setLoadingMessages(true);

        const { type: npubType, data: npubData } = nip19.decode(lawyerNpub);
        if (npubType !== "npub") throw new Error("Invalid lawyer npub");
        const lawyerPubkey = npubData as string;

        // fetch historical DMs only for this lawyer
        const historical = await fetchHistoricalDMs({
          relays: RELAYS,
          userNsec,
          lawyerNpub,
          limit: 100
        });

        if (!isMounted) return;

        const filteredHistorical = historical
          .filter(msg => msg.sender === lawyerPubkey || (msg as any).isMe)
          .map(msg => ({
            id: msg.id,
            content: msg.content,
            timestamp: msg.created_at,
            isMe: (msg as any).isMe || false
          }));

        setMessages(filteredHistorical);

        // subscribe to new messages for this lawyer only
        unsubscribe = subscribeToNip04DMs({
          relays: RELAYS,
          userNsec,
          onMessage: (msg) => {
            const isFromCurrentLawyer = msg.sender === lawyerPubkey;
            const isSentByMe = msg.isMe;

            if (!isFromCurrentLawyer && !isSentByMe) return; // ignore unrelated messages

            setMessages(prev => {
              if (prev.some(m => m.id === msg.id)) return prev;
              return [...prev, {
                id: msg.id,
                content: msg.content,
                timestamp: msg.created_at,
                isMe: !!msg.isMe
              }];
            });
          }
        });

      } catch (err) {
        console.error("Failed to initialize chat:", err);
      } finally {
        if (isMounted) setLoadingMessages(false);
      }
    };

    initChat();

    return () => {
      isMounted = false;
      if (unsubscribe) unsubscribe();  // unsubscribe from old lawyer
      setMessages([]);                // clear old messages on lawyer switch or chat close
    };
  }, [chatOpen, lawyerNpub]);

  // ---------------------- fetchers ----------------------
  const fetchUnavailableSlots = useCallback(async () => {
    if (!lawyerId) return;

    setLoading(true);
    setError(null);

    try {
      const response = await api.get(`/lawyer_unavailable_slots/${lawyerId}`);
      const apiSlots = response.data as UnavailableSlotsWithNpub;

      const nostrSlots = await fetchLawyerNostrCalendarEvents({
        relays: RELAYS,
        lawyerPublicKey: apiSlots.npub?.npub,
        lawyerId: +lawyerId,
      }).catch((e) => {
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
      const response = await api.get(`/get_my_bookings/${lawyerId}`);
      const data = response.data;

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

  /** Validates user/lawyer/slot, opens payment modal or Pro Bono flow. */
  const handleBookAppointment = async () => {
    if (!lawyerId || !selectedDate || !selectedTimeSlot) return;

    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
    if (!slot) return;

    if (isBefore(slot.startTime, new Date())) {
      showAlert("Cannot book a time slot that has already passed.", "warning");
      return;
    }

    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const userNsec = accountInfo.nsec;

    if (!userNsec) {
      showAlert("You must log in using your Nostr private key first.", "warning");
      return;
    }

    if (!lawyerNpub) {
      console.error("Lawyer npub not loaded.");
      return;
    }

    setChatOpen(false);

    setShowPaymentModal(true);

  };

  const handleSendCustomDM = async () => {
    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const userNsec = accountInfo.nsec;

    if (!userNsec) {
      showAlert("You must log in first using Nostr private key", "warning");
      return;
    }

    if (!lawyerNpub) {
      showAlert("Lawyer npub not loaded yet.", "warning");
      return;
    }

    if (!customDM.trim()) {
      showAlert("Message cannot be empty!", "warning");
      return;
    }

    try {
      await sendNip04DM({
        relays: RELAYS,
        senderNsec: userNsec,
        recipientNpub: lawyerNpub,
        message: customDM.trim(),
      });

      // Add message to chat (as sent by me)
      setMessages((prev) => [...prev, {
        id: `temp-${Date.now()}`,
        content: customDM.trim(),
        timestamp: Math.floor(Date.now() / 1000),
        isMe: true
      }]);

      setCustomDM(""); // clear textarea
    } catch (err) {
      console.error(err);
      showAlert("Failed to send custom DM.", "danger");
    }
  };

  const handleCloseModal = () => setShowPaymentModal(false);

  const uploadProBonoS3 = async (file: File) => {
    const fileType = file.type || "application/pdf";
    console.log(`Uploading file: ${file.name}, detected type: ${file.type}, using type: ${fileType}`);
    const res = await api.post(`/api/pro_bono_upload`, { file_type: fileType });
    const { upload_url, file_key } = res.data;
    await axios.put(upload_url, file, { headers: { "Content-Type": fileType } });
    return file_key;
  };

  /**
   * Handles Pro Bono document submission: uploads files to S3 and stores keys in the database.
   * @param e - Form submission event
   */
  const handleSubmitProBono = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!declarationFile || !indigencyFile) {
      showAlert("Please upload both the completed declaration and certificate of indigency.", "warning");
      return;
    }

    try {
      console.log("Uploading pro bono files...");

      const [declarationKey, indigencyKey] = await Promise.all([
        uploadProBonoS3(declarationFile),
        uploadProBonoS3(indigencyFile),
      ]);

      // const declarationUrl = await uploadProBonoS3(declarationFile);
      // const indigencyUrl = await uploadProBonoS3(indigencyFile);

      console.log("Uploaded Declaration:", declarationKey);
      console.log("Uploaded Certificate of Indigency:", indigencyKey);

      storeProBonoDb(declarationKey, indigencyKey);

      showAlert("Pro bono application submitted successfully!", "success");
      setIsProBonoOpen(false);
    } catch (err) {
      console.error("Upload failed:", err);
      showAlert("Failed to upload pro bono documents. Please try again.", "danger");
    }
  };

  /**
   * Stores Pro Bono document keys in the database linked to the lawyer and current user.
   * @param declarationKey - S3 key for the declaration of indigency
   * @param indigencyKey - S3 key for the certificate of indigency
   */
  const storeProBonoDb = async (declarationKey: string, indigencyKey: string) => {
    try {
      const res = await api.post(`/db_api/pro_bono_store`, {
        lawyer_id: Number(lawyerId),
        document1: declarationKey,
        document2: indigencyKey,
      },
      );

      console.log("Pro bono stored in db:", res.data);
    } catch (err) {
      console.error("Error storing pro bono documents:", err);
      showAlert("Failed to store pro bono documents. Please try again.", "danger");
    }
  }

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
    const daysOfWeek = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  // Calculate how many empty cells to prepend so the 1st of the month
  // appears under the correct weekday column. getISODay returns 1..7 (Mon..Sun)
  const leadingEmptyCount = getISODay(monthStart) - 1; // 0..6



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
          {/* leading empty cells for days before the 1st of the month */}
          {Array.from({ length: leadingEmptyCount }).map((_, i) => (
            <div key={`empty-${i}`} className={`${styles.dayCell} ${styles.otherMonth}`} />
          ))}

          {monthDays.map((day) => {
            const indicator = getAvailabilityIndicator(day);
            const isPastDate = isBefore(startOfDay(day), startOfDay(new Date()));
            const isOtherMonth = !isSameMonth(day, currentDate);

            // Determine circle classes (Calendly style)
            const isAvailable = !isDayCompletelyUnavailable(day) && getAvailableSlotsForDate(day).length > 0;
            const isSelected = selectedDate && format(selectedDate, "yyyy-MM-dd") === format(day, "yyyy-MM-dd");

            return (
              <div
                key={day.toISOString()}
                className={`${styles.dayCell} ${isToday(day) ? styles.today : ""} ${isOtherMonth ? styles.otherMonth : ""} ${isPastDate ? styles.disabledDay : ""}`}
                onClick={() => {
                  if (!isPastDate) handleDayClick(day);
                }}
              >
                <span className={`${styles.dayNumber} ${isSelected ? styles.selectedDayNumber : ""} ${isAvailable ? styles.availableDayNumber : ""}`}>
                  {format(day, "d")}
                </span>

                {isSameMonth(day, currentDate) && !isPastDate && (
                  <span className={`${styles.indicator} ${styles[indicator]}`}></span>
                )}

                {/* Calendly-style circle */}
                {isAvailable ? (
                  <div className={`${styles.dateCircle} ${isSelected ? styles.dateCircleActive : ""}`} />
                ) : null}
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
      <div className={styles.pageWrapper}>
        <div className={styles.bookingCard}>
          <div className={styles.leftPane}>
            <div className={styles.card}>
              <p>Loading appointments...</p>
            </div>
          </div>
          <div className={styles.rightPane}>
            <div className={styles.card}>
              <p>Loading calendar...</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.pageWrapper}>
        <div className={styles.bookingCard}>
          <div className={styles.leftPane}>
            <div className={styles.card}>
              <p>Error: {error}</p>
              <button onClick={fetchUnavailableSlots} style={{ marginTop: "10px" }}>
                Retry
              </button>
            </div>
          </div>
          <div className={styles.rightPane}>
            <div className={styles.card}>
              <p>Calendar unavailable.</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.pageWrapper}>
      {/* <button className={styles.backBtn} onClick={() => navigate(-1)}>Back</button> */}
      <div className={styles.bookingCard}>

        {/* LEFT: Lawyer info */}
        <div className={styles.leftPane}>
          <div
            className={styles.avatarNameWrapper}
            onClick={() => setShowLawyerDetails(true)}
          >
            <img src={lawyer.image} alt={lawyer.name} className={styles.avatar} />
            <div className={styles.personName}>{lawyer.name}</div>
          </div>

          <div className={styles.infoRow}>
            <div>1 hour duration</div>
          </div>

          <div className={styles.infoRow}>
            <div>Web conferencing details provided upon confirmation.</div>
          </div>

          <div className={styles.buttonGroup}>
            <button
              className={styles.chatBtn}
              onClick={() => setChatOpen(true)}
            >
              Send encrypted message
            </button>

            <div className={styles.probonoWrapper}>
              <button
                className={styles.submitDocs}
                onClick={() => setIsProBonoOpen(true)}
              >
                Apply for Pro bono
              </button>

              <span className={styles.infoWrapper}>
                <span className={styles.infoIcon}>?</span>
                <span className={styles.tooltip}>
                  Pro bono means free legal services provided to those who cannot afford them.
                </span>
              </span>
            </div>
          </div>


          {/* LEFT PANE - Add this after the Cert section */}
          <div className={styles.Cert}>
            <div>Here's why I'm the GOAT</div>

            <img
              src="/src/static/6AMJLM4.jpg"
              alt="Lawyer Information"
              className={styles.certImage}
            />

            <div>and that's why I'm your GOAT — today, tomorrow, and every time you need someone who delivers.</div>
          </div>


              <button
                className={styles.hireBtn}
                onClick={() => setShowOnchainModal(true)}
              >
                Hire this lawyer?
              </button>



          {/* footer small links */}
          <div className={styles.footerLinks}>
            <a href="#" onClick={(e) => e.preventDefault()}>Cookie settings</a>
            <span className={styles.separator}>|</span>
            <a href="#" onClick={(e) => e.preventDefault()}>Report abuse</a>
          </div>
        </div>

        {/* RIGHT: Calendar */}
        <div className={styles.rightPane}>
          <h4 className={styles.sectionTitle}>Select Video Conference Date &amp; Time</h4>

          <div className={styles.card}>
            {selectedDate ? renderDayView() : renderMonthView()}

            <div className={styles.timezoneRow}>
              <span style={{ color: "#22c55e", fontWeight: 600, fontSize: "20px", marginRight: 4, marginBottom: 4 }}>●</span> Slots available
              &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
              <span style={{ color: "#eab308", fontWeight: 600, fontSize: "20px", marginRight: 4, marginBottom: 4 }}>●</span> Limited availability
              &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
              <span style={{ color: "#ef4444", fontWeight: 600, fontSize: "20px", marginRight: 4, marginBottom: 4 }}>●</span> Fully booked
            </div>
          </div>

          {/* Bookings list below calendar */}
          <div className={styles.bookingsSection}>
            <h4 className={styles.sectionTitle}>My Scheduled Video Conferences</h4>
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
        </div>
      </div>

      {/* Chat Panel (keeps existing chat UI but not altering logic) */}
      <div className={`${styles.chatPanel} ${chatOpen ? styles.chatPanelOpen : ""}`}>
        <div className={styles.chatHeader}>

          <button
            className={styles.chatCloseButton}
            onClick={() => setChatOpen(false)}
          >
            Close
          </button>

          <div
            className={styles.chatHeaderCenter}
          >
            <span className={styles.chatHeaderTitle}>NIP-17</span>
          </div>

        </div>

        <div className={styles.chatMessages} ref={chatMessagesRef}>
          {loadingMessages ? (
            <div className={styles.loadingMessages}>Loading messages...</div>
          ) : (
            <>
              <div className={styles.messageBubbleOther}>
                Here you can send encrypted messages to your lawyer.
              </div>

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={msg.isMe ? styles.messageBubbleMe : styles.messageBubbleOther}
                >
                  {msg.content}
                  <div className={styles.messageTimestamp}>
                    {format(new Date(msg.timestamp * 1000), "h:mm a")}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>

        <div className={styles.chatComposer}>
          <textarea
            value={customDM}
            onChange={(e) => setCustomDM(e.target.value)}
            placeholder="Aa"
            className={styles.chatTextarea}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendCustomDM();
              }
            }}
          />

          <button className={styles.sendButton} onClick={handleSendCustomDM}>
            Send
          </button>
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
          onPaymentSuccess={async () => {
            console.log('Payment succeeded! Notify lawyer or refresh UI here.');
            const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
            const userNsec = accountInfo.nsec;

            if (!userNsec || !lawyerNpub) return;

            const availableSlots = getAvailableSlotsForDate(selectedDate!);
            const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
            if (!slot) return;

            try {
              await sendNip04DM({
                relays: RELAYS,
                senderNsec: userNsec,
                recipientNpub: lawyerNpub,
                message: `New video conference:
Date: ${format(selectedDate!, "MMMM d, yyyy")}
Time: ${slot.display}`,
              });

            } catch (err) {
              console.error("Failed to send DM after payment:", err);
              showAlert("Payment successful, but failed to notify lawyer.", "warning");
            }
          }}
        />
      )}



      {isProBonoOpen && (
        <div className={styles.modalOverlay} onClick={() => setIsProBonoOpen(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <p className={styles.instructions}>
              To apply for pro bono legal services, please follow these steps:
            </p>
            <ol className={styles.instructionList}>
              <li>
                Download the form: <strong>Qualified Beneficiary Declaration</strong>
              </li>
              <li>Fill out and notarize the declaration</li>
              <li>Upload the completed declaration along with your <strong>Certificate of Indigency</strong> below</li>
            </ol>

            <div className={styles.downloadSection}>
              <a
                href="/Qualified-Beneficiary-Declaration.pdf"
                download
                className={styles.downloadBtn}
              >
                Download Form
              </a>
            </div>

            <form
              onSubmit={handleSubmitProBono}
            >
              <label>
                Upload Completed Declaration (PDF only)
                <input
                  type="file"
                  accept=".pdf"
                  onChange={(e) =>
                    e.target.files && setDeclarationFile(e.target.files[0])
                  }
                  required
                />
              </label>

              {declarationFile && <p>Uploaded: {declarationFile.name}</p>}

              <label>
                Upload Certificate of Indigency (PDF only)
                <input
                  type="file"
                  accept=".pdf"
                  onChange={(e) =>
                    e.target.files && setIndigencyFile(e.target.files[0])
                  }
                  required
                />
              </label>

              {indigencyFile && <p>Uploaded: {indigencyFile.name}</p>}

              <button type="submit" className={styles.submitBtn}>
                Submit Application
              </button>

              <button
                type="button"
                className={styles.cancelBtn}
                onClick={() => setIsProBonoOpen(false)}
              >
                Close
              </button>
            </form>
          </div>
        </div>
      )}

{lawyerId && lawyerNpub && (
  <OnchainPaymentModal
    isOpen={showOnchainModal}
    onClose={() => setShowOnchainModal(false)}
    lawyerId={lawyerId}
    lawyerNpub={lawyerNpub}
    onPaymentSuccess={async (paymentData?: OnchainPaymentSuccessData) => {
      console.log('✅ On-chain payment succeeded! Notifying lawyer...');
      
      const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
      const userNsec = accountInfo.nsec;
      
      if (!userNsec || !lawyerNpub) {
        console.error('Missing nsec or lawyer npub');
        showAlert('Unable to send notification. Please contact the lawyer directly.', 'warning');
        return;
      }

      try {
        // ✅ FIXED: Use forward_txid (the transaction lawyer will receive)
        const message = paymentData?.forward_txid 
          ? `Bitcoin payment Received!

Transaction ID: ${paymentData.forward_txid}
Amount: ${paymentData.amount_sats?.toLocaleString() || 'N/A'} sats

This transaction has been sent directly to your wallet!`
          : `⚠️ Bitcoin payment received but forwarding incomplete

Payment received but forward transaction not yet available.
Original TXID: ${paymentData?.incoming_txid || 'N/A'}
Amount: ${paymentData?.amount_sats?.toLocaleString() || 'N/A'} sats

Please check your wallet or contact support.`;

        await sendNip04DM({
          relays: RELAYS,
          senderNsec: userNsec,
          recipientNpub: lawyerNpub,
          message: message,
        });
        
        console.log('✅ Notification sent to lawyer via Nostr DM');
        
        // Show success message to user
        if (paymentData?.forward_txid) {
          showAlert(`Payment successful! Your lawyer has been notified and will receive ${paymentData.amount_sats?.toLocaleString()} sats.`, 'success');
        } else {
          showAlert('Payment received but forwarding is still processing. Your lawyer will be notified once complete.', 'info');
        }
        
      } catch (err) {
        console.error("Failed to send DM after on-chain payment:", err);
        const errorMessage = err instanceof Error ? err.message : 'Unknown error';
        const txidToShow = paymentData?.forward_txid || paymentData?.incoming_txid || 'N/A';  // ✅ MOVED INSIDE catch block
        showAlert(
          `Payment successful! However, we couldn't send an automatic notification to the lawyer.\n\n` +
          `Error: ${errorMessage}\n\n` +
          `Transaction ID: ${txidToShow}\n\n` +
          `Please contact the lawyer directly to confirm they received the payment.`,
          'warning'
        );
      }
    }}
  />
)}

{/* Optional: Add a tooltip explaining the button */}
{!lawyerId || !lawyerNpub ? (
  <div className={styles.hireButtonTooltip}>
    ℹ️ Please select a lawyer to hire
  </div>
) : null}


      {/* Lawyer Details Bottom Sheet */}
      {showLawyerDetails && (
        <div
          className={styles.lawyerSheetOverlay}
          onClick={() => setShowLawyerDetails(false)}
        ></div>
      )}
      <div className={`${styles.lawyerSheet} ${showLawyerDetails ? styles.lawyerSheetOpen : ""}`}>
        <div className={styles.lawyerSheetHeader}>
          <span></span>
          <button className={styles.doneButton}
            onClick={() => setShowLawyerDetails(false)}>Done</button>
        </div>

        <div className={styles.lawyerSheetContent}>
          <img src={lawyer.image} alt={lawyer.name} className={styles.lawyerSheetImage} />
          <h3>{lawyer.name}</h3>
          <p>{lawyer.about}</p>
          <p
            style={{ cursor: "pointer", fontWeight: "500" }}
            onClick={() => {
              navigator.clipboard.writeText(lawyer.npub);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
          >
            {hover ? "Tap to copy lawyer's npub" : lawyer.npub}
          </p>

          {copied && (
            <div style={{
              textAlign: 'center',
              fontSize: '14px',
              color: '#007AFF',
              fontWeight: 'bold',
            }}>
              Successfully Copied!
            </div>
          )}

        </div>
      </div>
    </div>


  );
}
