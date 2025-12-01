import React from "react";
import styles from "./SidebarInfo.module.css";

interface SidebarInfoProps {
  lawyer?: {
    name: string;
    image: string;
    about?: string;
    yearsExperience?: number;
    rating?: number;
  };
  selectedDate?: Date | null;
  selectedTimeSlot?: string;
  timeSlotDisplay?: string;
  onClose?: () => void;
}

const SidebarInfo: React.FC<SidebarInfoProps> = ({
  lawyer,
  selectedDate,
  selectedTimeSlot,
  timeSlotDisplay,
  onClose
}) => {
  if (!lawyer) return null;

  return (
    <div className={styles.sidebar}>
      {onClose && <button className={styles.closeButton} onClick={onClose}>×</button>}
      <div className={styles.profile}>
        <img src={lawyer.image} alt={lawyer.name} className={styles.image} />
        <h2 className={styles.name}>{lawyer.name}</h2>
        {lawyer.about && <p className={styles.about}>{lawyer.about}</p>}
        {lawyer.yearsExperience && <p>Experience: {lawyer.yearsExperience} years</p>}
        {lawyer.rating && <p>Rating: {lawyer.rating}/5</p>}
      </div>

      {selectedDate && selectedTimeSlot && (
        <div className={styles.bookingInfo}>
          <h3>Selected Appointment</h3>
          <p>Date: {selectedDate.toLocaleDateString()}</p>
          <p>Time: {timeSlotDisplay}</p>
        </div>
      )}
    </div>
  );
};

export default SidebarInfo;
