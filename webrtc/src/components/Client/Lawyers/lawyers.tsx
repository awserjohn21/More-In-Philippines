import React, { useState, useEffect } from 'react';
import styles from './Lawyers.module.css';
import { useNavigate } from 'react-router-dom';
import { SimplePool } from "nostr-tools";
import { nip19 } from "nostr-tools";
import { API_URL } from '../../../config/api';
import axios from 'axios';
import * as geohash from 'ngeohash';
import api from '../../Utils/apiClient';


interface PlaceType {
  country?: string;
  region?: string;
  sub_region?: string;
  municipality?: string;
  neighborhood?: string;
  street?: string;
}

interface Lawyer {
  id: string;
  name: string;
  image: string;
  about?: string;
  yearsExperience?: number;
  rating?: number;
  npub?: string; // Temporary for profile fetching
  address?: string;
  label?: PlaceType;
  geohash?: string;
  distance?: number; // Distance in kilometers (for nearest search)
}


/** Public lawyers list: fetches from API, enriches with Nostr metadata (name, picture), navigates to booking. */
const LawyersPage: React.FC = () => {
  const navigate = useNavigate();
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);
  const [filteredLawyers, setFilteredLawyers] = useState<Lawyer[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLabel, setSearchLabel] = useState<PlaceType | null>(null);
  const [searchGeohash, setSearchGeohash] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchTimeout, setSearchTimeout] = useState<NodeJS.Timeout | null>(null);
  const [showingNearestLawyers, setShowingNearestLawyers] = useState(false);
  const [exactMatchCount, setExactMatchCount] = useState(0);
  const [clientGeohash, setClientGeohash] = useState<string | null>(null);


  useEffect(() => {
    if (!clientGeohash || lawyers.length === 0) return;

    // Only sort if no active search
    if (searchLabel) return;

    const sorted = [...lawyers]
      .map(lawyer => ({
        ...lawyer,
        distance: lawyer.geohash
          ? getDistanceBetweenGeohashes(clientGeohash, lawyer.geohash)
          : Infinity
      }))
      .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));

    setLawyers(sorted);
  }, [clientGeohash]);


  /** Fetches lawyers from API and then Nostr profiles; sets lawyers state. */
  useEffect(() => {
    const fetchLawyers = async () => {
      try {
        // const response = await fetch(`${API_URL}/lawyers`, {
        //   method: 'GET',
        //   credentials: 'include'
        // });
        const response = await api.get(
          `/lawyers`,
        );
        if (response.status === 200) {
          const data = await response.data;
          const transformedLawyers: Lawyer[] = data.map((lawyer: { npub: string; id: number }) => ({
            id: lawyer.id.toString(),
            name: lawyer.npub.length > 12 ? `${lawyer.npub.slice(0, 8)}....${lawyer.npub.slice(-5)}` : lawyer.npub,
            image: 'https://www.creativefabrica.com/wp-content/uploads/2019/05/Lawyer-icon-by-hellopixelzstudio.jpg',
            about: 'No available bio', // Default about text
            npub: lawyer.npub // Store full npub for profile fetching
          }));
          setLawyers(transformedLawyers);

          // Get client location
          if (!navigator.geolocation) {
            console.log("Geolocation not supported");
            return;
          }

          // navigator.geolocation.getCurrentPosition(
          //   (position) => {
          //     console.log("Latitude:", position.coords.latitude);
          //     console.log("Longitude:", position.coords.longitude);
          //     console.log("Accuracy:", position.coords.accuracy);
          //   },
          //   (error) => {
          //     console.error("Error:", error.message);
          //   },
          //   {
          //     enableHighAccuracy: true,
          //     timeout: 10000,
          //   }
          // );
          navigator.geolocation.getCurrentPosition(
            (position) => {
              const { latitude, longitude } = position.coords;
              const clientHash = geohash.encode(latitude, longitude, 7); // precision 7 ≈ 150m accuracy
              setClientGeohash(clientHash);
            },
            (error) => {
              console.error("Error:", error.message);
            },
            {
              enableHighAccuracy: true,
              timeout: 10000,
            }
          );


          
          // Fetch Nostr profiles for all lawyers
          await fetchNostrProfiles(data);
        } else {
          console.error('Failed to fetch lawyers:', response.statusText);
        }
      } catch (error) {
        console.error('Error fetching lawyers:', error);
      }
    };

    /** Fetches kind-0 metadata for each lawyer npub and updates lawyers state with name/picture. */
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
                        geohash: meta.geohash || undefined,
                        label: meta.label || undefined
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

  // Calculate distance between two geohashes in kilometers
  const getDistanceBetweenGeohashes = (hash1: string, hash2: string): number => {
    try {
      const coords1 = geohash.decode(hash1);
      const coords2 = geohash.decode(hash2);
      
      // Haversine formula to calculate distance
      const R = 6371; // Earth's radius in kilometers
      const dLat = (coords2.latitude - coords1.latitude) * Math.PI / 180;
      const dLon = (coords2.longitude - coords1.longitude) * Math.PI / 180;
      const lat1 = coords1.latitude * Math.PI / 180;
      const lat2 = coords2.latitude * Math.PI / 180;

      const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                Math.sin(dLon/2) * Math.sin(dLon/2) * Math.cos(lat1) * Math.cos(lat2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
      const distance = R * c;
      
      return distance;
    } catch (error) {
      console.error('Error calculating distance:', error);
      return Infinity;
    }
  };

  // Find nearest lawyers within radius when no exact matches found
  const findNearestLawyers = (searchGeohash: string, radiusKm: number = 500) => {
    const lawyersWithDistance = lawyers
      .filter(lawyer => lawyer.geohash) // Only lawyers with geohash
      .map(lawyer => ({
        ...lawyer,
        distance: getDistanceBetweenGeohashes(searchGeohash, lawyer.geohash!)
      }))
      // .filter(lawyer => lawyer.distance <= radiusKm)
      .sort((a, b) => a.distance - b.distance);
    
    return lawyersWithDistance;
  };

  // Handle location search using geocode API with debounce
  const handleLocationSearch = async (query: string) => {
    setSearchQuery(query);
    
    // Clear existing timeout
    if (searchTimeout) {
      clearTimeout(searchTimeout);
    }
    
    if (!query.trim()) {
      setSearchLabel(null);
      setSearchGeohash(null);
      setFilteredLawyers(lawyers);
      setIsSearching(false);
      setShowingNearestLawyers(false);
      setExactMatchCount(0);
      return;
    }

    setIsSearching(true);
    
    // Debounce the API call
    const timeout = setTimeout(async () => {
      try {
        const response = await api.post(
          `/api/geocode`,
          { address: query },
        );

        if (response.data && response.data.label) {
          setSearchLabel(response.data.label);
          setSearchGeohash(response.data.geohash || null);
          filterLawyersByLocation(response.data.label, response.data.geohash);
        } else {
          setSearchLabel(null);
          setSearchGeohash(null);
          setFilteredLawyers(lawyers);
          setShowingNearestLawyers(false);
          setExactMatchCount(0);
        }
      } catch (error) {
        console.error('Error searching location:', error);
        setSearchLabel(null);
        setSearchGeohash(null);
        setFilteredLawyers(lawyers);
        setShowingNearestLawyers(false);
        setExactMatchCount(0);
      } finally {
        setIsSearching(false);
      }
    }, 500); // 500ms debounce
    
    setSearchTimeout(timeout);
  };

  // Filter lawyers based on location label specificity
  const filterLawyersByLocation = (searchLabel: PlaceType, searchGeohash?: string) => {
    const filtered = lawyers.filter(lawyer => {
      if (!lawyer.label) return false;

      // Match based on specificity - from most specific to least specific
      if (searchLabel.street) {
        return lawyer.label.street === searchLabel.street &&
               lawyer.label.neighborhood === searchLabel.neighborhood &&
               lawyer.label.municipality === searchLabel.municipality &&
               lawyer.label.sub_region === searchLabel.sub_region &&
               lawyer.label.region === searchLabel.region &&
               lawyer.label.country === searchLabel.country;
      }
      
      if (searchLabel.neighborhood) {
        return lawyer.label.neighborhood === searchLabel.neighborhood &&
               lawyer.label.municipality === searchLabel.municipality &&
               lawyer.label.sub_region === searchLabel.sub_region &&
               lawyer.label.region === searchLabel.region &&
               lawyer.label.country === searchLabel.country;
      }
      
      if (searchLabel.municipality) {
        return lawyer.label.municipality === searchLabel.municipality &&
               lawyer.label.sub_region === searchLabel.sub_region &&
               lawyer.label.region === searchLabel.region &&
               lawyer.label.country === searchLabel.country;
      }
      
      if (searchLabel.sub_region) {
        return lawyer.label.sub_region === searchLabel.sub_region &&
               lawyer.label.region === searchLabel.region &&
               lawyer.label.country === searchLabel.country;
      }
      
      if (searchLabel.region) {
        return lawyer.label.region === searchLabel.region &&
               lawyer.label.country === searchLabel.country;
      }
      
      if (searchLabel.country) {
        return lawyer.label.country === searchLabel.country;
      }

      return false;
    });

    // Always include nearby lawyers if we have a geohash
    if (searchGeohash) {
      const nearestLawyers = findNearestLawyers(searchGeohash, 500);
      
      // Get IDs of exact matches to avoid duplicates
      const exactMatchIds = new Set(filtered.map(lawyer => lawyer.id));
      
      // Filter out lawyers that are already in exact matches
      const nearbyOnly = nearestLawyers.filter(lawyer => !exactMatchIds.has(lawyer.id));
      
      // Combine: exact matches first, then nearby lawyers
      const combined = [...filtered, ...nearbyOnly];
      
      setFilteredLawyers(combined);
      setExactMatchCount(filtered.length);
      setShowingNearestLawyers(nearbyOnly.length > 0);
    } else {
      setFilteredLawyers(filtered);
      setExactMatchCount(0);
      setShowingNearestLawyers(false);
    }
  };

  // Update filtered lawyers when lawyers list changes
  useEffect(() => {
    if (searchLabel) {
      filterLawyersByLocation(searchLabel, searchGeohash || undefined);
    } else {
      setFilteredLawyers(lawyers);
    }
  }, [lawyers]);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (searchTimeout) {
        clearTimeout(searchTimeout);
      }
    };
  }, [searchTimeout]);

  const displayedLawyers = searchQuery ? filteredLawyers : lawyers;

  const handleSelectLawyer = (lawyer: Lawyer) => {
    const currentPath = window.location.pathname;
    console.log("lawyer: ", lawyer)
    navigate(`${currentPath}/${lawyer.id}/bookings` , {state: {lawyer}});
  };

  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <h1 className={styles.title}>Available Lawyers</h1>

        {/* Location Search Bar */}
        <div className={styles.searchContainer}>
          <input
            type="text"
            placeholder="Search by location (e.g., Taguig City, Metro Manila, Philippines)"
            value={searchQuery}
            onChange={(e) => handleLocationSearch(e.target.value)}
            className={styles.searchInput}
          />
          {isSearching && <div className={styles.searchLoader}>Searching...</div>}
          {/* {searchLabel && (
            <div className={styles.searchInfo}>
              Showing lawyers in: {' '}
              {[
                searchLabel.street,
                searchLabel.neighborhood,
                searchLabel.municipality,
                searchLabel.sub_region,
                searchLabel.region,
                searchLabel.country
              ].filter(Boolean).join(', ')}
              <button 
                className={styles.clearSearch}
                onClick={() => {
                  setSearchQuery('');
                  setSearchLabel(null);
                  setSearchGeohash(null);
                  setFilteredLawyers(lawyers);
                  setShowingNearestLawyers(false);
                  setExactMatchCount(0);
                }}
              >
                ✕
              </button>
            </div>
          )} */}
        </div>

        {/* Show message when displaying nearest lawyers */}
        {/* {showingNearestLawyers && filteredLawyers.length > 0 && (
          <div className={styles.searchInfo} style={{ backgroundColor: '#e3f2fd', marginBottom: '24px' }}>
            Showing lawyers in your area and nearby lawyers.
          </div>
        )} */}

        {displayedLawyers.length === 0 ? (
          <div className={styles.emptyState}>
            <h3>{searchQuery ? 'No lawyers found in this location' : 'No lawyers available'}</h3>
            <p>{searchQuery ? 'No lawyers found within 500 km of this location.' : 'Please check back later for available appointments.'}</p>
          </div>
        ) : (
          <>
            {/* Section header for lawyers in the area */}
            {showingNearestLawyers && exactMatchCount > 0 && (
              <div style={{ marginBottom: '16px' }}>
                <h2 style={{ fontSize: '1.5rem', fontWeight: '600', color: '#333' }}>
                  In {searchLabel && (<span>
                    {[
                      searchLabel.street,
                      searchLabel.neighborhood,
                      searchLabel.municipality,
                      searchLabel.sub_region,
                      searchLabel.region,
                      searchLabel.country,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>)} ({exactMatchCount})
                </h2>
              </div>
            )}
            
            <div className={styles.grid}>
              {displayedLawyers.slice(0, exactMatchCount > 0 ? exactMatchCount : displayedLawyers.length)
              // .filter((lawyer) =>   (lawyer.geohash && lawyer.distance && lawyer.distance < 100))
              .map((lawyer) => (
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
                        {lawyer.distance && lawyer.distance < 100 &&(
                          <span style={{ fontWeight: 'bold', marginLeft: '8px' }}>
                            ({lawyer.distance.toFixed(1)} km away)
                          </span>
                        )}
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

            {/* Section header for nearby lawyers */}
            {showingNearestLawyers && exactMatchCount > 0 && displayedLawyers.length > exactMatchCount && (
              <div style={{ marginTop: '48px', marginBottom: '16px' }}>
                <h2 style={{ fontSize: '1.5rem', fontWeight: '600', color: '#333' }}>
                  Other Lawyers ({displayedLawyers.length - exactMatchCount})
                </h2>
              </div>
            )}

            {/* Nearby lawyers grid */}
            {showingNearestLawyers && exactMatchCount > 0 && displayedLawyers.length > exactMatchCount && (
              <div className={styles.grid}>
                {displayedLawyers.slice(exactMatchCount)
                // .filter((lawyer) => lawyer.distance && lawyer.distance < 100)
                .map((lawyer) => (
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
                          {lawyer.distance && lawyer.distance < 100 && (
                            <span style={{ fontWeight: 'bold', marginLeft: '8px' }}>
                              ({lawyer.distance.toFixed(1)} km away)
                            </span>
                          )}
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
          </>
        )}
      </div>
    </div>
  );
};

export default LawyersPage;