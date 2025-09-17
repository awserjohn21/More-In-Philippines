import React from "react";
import styles from "./Feed.module.css";
import { useFeedSocket } from "./events";
import { useState, useCallback } from "react";
import { Event } from "nostr-tools";
import { UserName } from "./UserName";


const Feed: React.FC = () => {


    const [events, setEvents] = useState<Event[]>([]);

    const handleNewPost = useCallback((newEvent: Event) => {
        setEvents((prev) => [...prev, newEvent]); // append at end
        }, []);

        useFeedSocket(handleNewPost);

        const formatTimestamp = (timestamp: string): string => {
        

        const date = new Date(timestamp);
        const now = new Date();
        const diffInMs = now.getTime() - date.getTime();

        const diffInMinutes = Math.floor(diffInMs / (1000 * 60));
        const diffInHours = Math.floor(diffInMs / (1000 * 60 * 60));
        const diffInDays = Math.floor(diffInMs / (1000 * 60 * 60 * 24));

        if (diffInMinutes < 1) {
            return "Just now";
        } else if (diffInMinutes < 60) {
            return `${diffInMinutes}m ago`;
        } else if (diffInHours < 24) {
            return `${diffInHours}h ago`;
        } else {
            return `${diffInDays}d ago`;
        }
    };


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
      .filter(part => part.length > 0) // remove empty parts
      .map((part, index) => {
        if (part.startsWith("#")) {
          return (
            <span key={index} className={styles.hashtag}>
              {part}{" "}
            </span>
          );
        }
        // Check if it's a regular URL (not an image)
        if (part.match(/https?:\/\/[^\s]+/)) {
          return (
            <a 
              key={index} 
              href={part} 
              target="_blank" 
              rel="noopener noreferrer"
              className={styles.link}
            >
              {part}{" "}
            </a>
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
            // Hide broken images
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

// Updated component return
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
