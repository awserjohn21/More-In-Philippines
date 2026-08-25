import type { NavigateFunction } from 'react-router-dom';

/**
 * Landing-page section links (`#counsel`, `#product`, `#how`) only exist on
 * `/` — scroll in place when already there, otherwise navigate to `/` with
 * the hash so App.tsx's own hash-scroll effect can pick it up once mounted.
 * Shared so pages other than the landing page itself (e.g. `/lawyers`) can
 * reuse the same nav links and land in the same place.
 */
export function goToAnchor(navigate: NavigateFunction, anchor: string) {
  if (window.location.pathname === '/') {
    document.querySelector(anchor)?.scrollIntoView({ behavior: 'smooth' });
  } else {
    navigate(`/${anchor}`);
  }
}
