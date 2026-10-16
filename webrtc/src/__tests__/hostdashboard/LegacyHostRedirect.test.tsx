import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import LegacyHostRedirect from '../../components/Routes/LegacyHostRedirect';

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  return <div data-testid="location">{`${pathname}${search}${hash}`}</div>;
}

const renderAt = (entry: string) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/superadmin/*" element={<LegacyHostRedirect />} />
        <Route path="/host/*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );

describe('LegacyHostRedirect', () => {
  it('sends a bookmarked /superadmin tab to the same tab under /host', () => {
    renderAt('/superadmin/accounts');
    expect(screen.getByTestId('location')).toHaveTextContent('/host/accounts');
  });

  it('keeps the nested lawyer path, query string and hash', () => {
    renderAt('/superadmin/lawyers/npub1x?y=1#top');
    expect(screen.getByTestId('location')).toHaveTextContent('/host/lawyers/npub1x?y=1#top');
  });

  it('sends the bare /superadmin landing to /host', () => {
    renderAt('/superadmin');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/host$/);
  });
});
