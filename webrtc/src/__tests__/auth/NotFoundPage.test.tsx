import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import NotFoundPage from '../../components/Misc/NotFoundPage';

jest.mock('../../components/Misc/PublicNav', () => ({
  __esModule: true,
  default: () => <nav data-testid="public-nav" />,
}));

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<div>home page</div>} />
        <Route path="/privacy" element={<div>privacy page</div>} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </MemoryRouter>,
  );

describe('NotFoundPage catch-all', () => {
  it('renders for an unknown URL and goes home on click', () => {
    renderAt('/no/such/page');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByTestId('public-nav')).toBeInTheDocument();
    expect(screen.getByText('Error 404')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /paper mascot/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to home' }));
    expect(screen.getByText('home page')).toBeInTheDocument();
  });

  it('does not shadow a defined route', () => {
    renderAt('/privacy');
    expect(screen.getByText('privacy page')).toBeInTheDocument();
    expect(screen.queryByText('Page not found')).not.toBeInTheDocument();
  });
});
