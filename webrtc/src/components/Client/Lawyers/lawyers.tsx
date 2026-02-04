import React, { useState, useEffect } from 'react';
import styles from './Lawyers.module.css';
import { useNavigate } from 'react-router-dom';
import { SimplePool } from "nostr-tools";
import { nip19 } from "nostr-tools";
import { API_URL } from '../../../config/api';
interface Lawyer {
  id: string;
  name: string;
  image: string;
  about?: string;
  yearsExperience?: number;
  rating?: number;
  npub?: string; // Temporary for profile fetching
  address?: string;
}


const LawyersPage: React.FC = () => {
  const navigate = useNavigate();
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);

  useEffect(() => {
    const fetchLawyers = async () => {
      try {
        const response = await fetch(`${API_URL}/lawyers`, {
          method: 'GET',
          credentials: 'include'
        });
        if (response.ok) {
          const data = await response.json();
          const transformedLawyers: Lawyer[] = data.map((lawyer: { npub: string; id: number }) => ({
            id: lawyer.id.toString(),
            name: lawyer.npub.length > 12 ? `${lawyer.npub.slice(0, 8)}....${lawyer.npub.slice(-5)}` : lawyer.npub,
            image: 'https://www.creativefabrica.com/wp-content/uploads/2019/05/Lawyer-icon-by-hellopixelzstudio.jpg',
            about: 'No available bio', // Default about text
            npub: lawyer.npub // Store full npub for profile fetching
          }));
          setLawyers(transformedLawyers);
          
          // Fetch Nostr profiles for all lawyers
          await fetchNostrProfiles(data);
        } else {
          console.error('Failed to fetch lawyers:', response.statusText);
        }
      } catch (error) {
        console.error('Error fetching lawyers:', error);
      }
    };

    const fetchNostrProfiles = async (apiData: { npub: string; id: number }[]) => {
      const pool = new SimplePool();
      const relays = [
        "wss://relay.damus.io",
        "wss://eden.nostr.land",
        "wss://nos.lol",
        "wss://nostr.wine",
        "wss://nostr.bitcoiner.social",
        "wss://feeds.nostr.band",
        "wss://relay.snort.social",
        "wss://nos.lol",
        "wss://nostr.oxtr.dev",
        "wss://purplerelay.com",
      ];

      try {
        // Convert npubs to hex pubkeys for querying
        const authors = apiData.map(lawyer => {
          try {
            const { type, data: pubkey } = nip19.decode(lawyer.npub);
            return type === 'npub' ? pubkey : null;
          } catch (error) {
            console.error('Error decoding npub:', lawyer.npub, error);
            return null;
          }
        }).filter(pubkey => pubkey !== null) as string[];

        if (authors.length === 0) {
          console.log('No valid npubs to query');
          return;
        }

        // Query all user profiles at once
        const sub = pool.subscribeMany(relays, { kinds: [0], authors }, {
          onevent: (metaEvent) => {
            try {
              const meta = JSON.parse(metaEvent.content);
              
              // Find the corresponding lawyer by matching pubkey
              const matchingApiLawyer = apiData.find(lawyer => {
                try {
                  const { data: pubkey } = nip19.decode(lawyer.npub);
                  return pubkey === metaEvent.pubkey;
                } catch {
                  return false;
                }
              });

              if (matchingApiLawyer) {
                setLawyers(prevLawyers => 
                  prevLawyers.map(lawyer => {
                    if (lawyer.id === matchingApiLawyer.id.toString()) {
                      return {
                        ...lawyer,
                        name: meta.displayName || meta.name || meta.username || lawyer.name,
                        image: meta.picture || meta.profileUrl || lawyer.image,
                        about: meta.about || meta.bio || lawyer.about,
                        address: meta.address || undefined,
                        geohash: meta.geohash || undefined
                      };
                    }
                    return lawyer;
                  })
                );
              }
            } catch (error) {
              console.error("Error parsing metadata:", error);
            }
          },
          oneose: () => {
            console.log("Profile metadata fetch completed");
            sub.close();
          }
        });

        // Auto-close subscription after timeout
        setTimeout(() => {
          sub.close();
          pool.close(relays);
        }, 10000);

      } catch (error) {
        console.error('Error fetching Nostr profiles:', error);
        pool.close(relays);
      }
    };

    fetchLawyers();
  }, []);

  const handleSelectLawyer = (lawyer: Lawyer) => {
    const currentPath = window.location.pathname;
    console.log("lawyer: ", lawyer)
    navigate(`${currentPath}/${lawyer.id}/bookings` , {state: {lawyer}});
  };

  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <h1 className={styles.title}>Available Lawyers</h1>

        {lawyers.length === 0 ? (
          <div className={styles.emptyState}>
            <h3>No lawyers available</h3>
            <p>Please check back later for available appointments.</p>
          </div>
        ) : (
          <div className={styles.grid}>
            {lawyers.map((lawyer) => (
              <div
                key={lawyer.id}
                className={styles.card}
                // onClick={() => handleSelectLawyer(lawyer)}
                role="button"
                tabIndex={0}
                aria-label={`Select ${lawyer.name}`}
              >
                <div className={styles.imageContainer}>
                  <img
                    src={lawyer.image}
                    alt={lawyer.name}
                    className={styles.lawyerImage}
                  />
                </div>
                <div className={styles.lawyerInfo}>
                  <h3 className={styles.lawyerName}>{lawyer.name}</h3>
                  {lawyer.about && (
                    <p className={styles.about}>{lawyer.about}</p>
                  )}
                  {lawyer.address && (
                    <p className={styles.address}>
                      <span className={styles.addressIcon}>📍</span>
                      {lawyer.address}
                    </p>
                  )}
                </div>
                <button
                  className={styles.selectButton}
                  onClick={(e) => {
                    e.stopPropagation(); // Prevent double-firing since card is also clickable
                    handleSelectLawyer(lawyer);
                  }}
                >
                  Book Appointment
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default LawyersPage;