import React from "react";
import styles from "./Feed.module.css";
import { useFeedSocket } from "./events";
import { useState, useCallback } from "react";
import { Event } from "nostr-tools";
import { UserName } from "./UserName";


/** Nostr feed: subscribes via useFeedSocket, appends events, renders with hashtags and images. */
const Feed: React.FC = () => {


  const [events, setEvents] = useState<Event[]>([]);

  /** Appends a new Nostr event to the feed state. */
  const handleNewPost = useCallback((newEvent: Event) => {
    setEvents((prev) => [...prev, newEvent]); // append at end
  }, []);

  useFeedSocket(handleNewPost);

  /** Renders note content with image URLs as img, hashtags styled, and other URLs as links. */
  const renderContentWithHashtagsAndImages = (content: string) => {
    // Regular expression to match image URLs (common image extensions)
    const imageUrlRegex = /https?:\/\/[^\s]+\.(jpg|jpeg|png|gif|webp|bmp|svg)(\?[^\s]*)?/gi;

    // First, extract image URLs from the content
    const imageUrls = content.match(imageUrlRegex) || [];

    // Remove image URLs from content to avoid displaying them as text
    let textContent = content;
    imageUrls.forEach(url => {
      textContent = textContent.replace(url, '');
    });

    const renderTextContent = () => {
      return textContent
        .trim()
        .split(/\s+/) // split on any whitespace
        .filter(part => part.length > 0)
        .map((part, index) => {
          if (part.startsWith("#")) {
            return (
              <span key={index} className={styles.hashtag}>
                {part}{" "}
              </span>
            );
          }

          // URL regex
          const urlMatch = part.match(/https?:\/\/[a-zA-Z0-9.-]+(?:\/[^\s]*)?/);
          if (urlMatch) {
            const url = urlMatch[0];
            const beforeUrl = part.substring(0, urlMatch.index);
            const afterUrl = part.substring(urlMatch.index! + url.length);

            return (
              <span key={index}>
                {beforeUrl}
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.link}
                >
                  {url}
                </a>
                {afterUrl}{" "}
              </span>
            );
          }

          return <span key={index}>{part} </span>;
        });
    };

    const renderImages = () => {
      return imageUrls.map((url, index) => (
        <div key={`img-${index}`} className={styles.imageContainer}>
          <img
            src={url}
            alt="Nostr post image"
            className={styles.postImage}
            loading="lazy"
            onError={(e) => {
              // Hide image if it fails to load
              e.currentTarget.style.display = 'none';
            }}
          />
        </div>
      ));
    };

    return (
      <div>
        <div className={styles.textContent}>
          {renderTextContent()}
        </div>
        {imageUrls.length > 0 && (
          <div className={styles.imagesSection}>
            {renderImages()}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <h1 className={styles.title}>Nostr Feed</h1>

        <div className={styles.feed}>
          {events.map((post) => (
            <div key={post.id} className={styles.card}>
              <UserName pubkey={post.pubkey} created_at={post.created_at} />
              <div className={styles.content}>
                {renderContentWithHashtagsAndImages(post.content)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Feed;