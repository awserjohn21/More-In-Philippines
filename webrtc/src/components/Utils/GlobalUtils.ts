/** 
 * Retrieves the value of a specific cookie by name.
 * @param name - The name of the cookie to find.
 * @returns The decoded cookie value if found, or null.
 */
export function getCookie(name: string): string | null {
  const cookies = document.cookie ? document.cookie.split('; ') : [];
  for (const c of cookies) {
    const [k, ...v] = c.split('=');
    if (k === name) {
      return decodeURIComponent(v.join('='));
    }
  }
  return null;
}

