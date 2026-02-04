export function getCookie(name: string): string | null {
  const cookies = document.cookie ? document.cookie.split('; ') : [];
  for (const c of cookies) {
    const [k, ...v] = c.split('=');
    if (k === name) 
    {
      return decodeURIComponent(v.join('='));
    }
  }
  return null;
}

