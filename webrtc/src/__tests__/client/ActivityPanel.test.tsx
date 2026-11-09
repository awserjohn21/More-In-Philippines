// Tests for the shared Activity panel behind the client, Host and lawyer bells. If these
// fail, a user would report a "Mark all as read" button on a list that cannot be marked read,
// a future booking listed under the wrong day heading, or update text that looks unstyled.

import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import EventOutlinedIcon from '@mui/icons-material/EventOutlined';

import ActivityPanel, { ActivityRowModel } from '../../components/Client/ActivityPanel';
import { lightTheme } from '../../theme';

const row = (over: Partial<ActivityRowModel> = {}): ActivityRowModel => ({
  key: 'a',
  title: 'Consultation starts within the hour',
  body: 'A booked consultation is about to begin.',
  at: new Date(),
  tone: 'warning',
  Icon: EventOutlinedIcon,
  unread: true,
  action: null,
  onClick: jest.fn(),
  ...over,
});

const renderPanel = (props: Partial<React.ComponentProps<typeof ActivityPanel>> = {}) =>
  render(
    <ThemeProvider theme={lightTheme}>
      <ActivityPanel rows={[row()]} width={400} emptyText="Nothing here." {...props} />
    </ThemeProvider>,
  );

describe('ActivityPanel', () => {
  it('shows no Mark all as read when onMarkAllRead is not given, even with unread rows', () => {
    renderPanel();
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
  });

  it('shows Mark all as read when onMarkAllRead is given and something is unread', () => {
    renderPanel({ onMarkAllRead: jest.fn() });
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeInTheDocument();
  });

  it('renders a string body as caption text', () => {
    renderPanel();
    const body = screen.getByText('A booked consultation is about to begin.');
    expect(body.className).toMatch(/MuiTypography-caption/);
  });

  it('shows an Upcoming heading above Today for a future row', () => {
    const later = new Date();
    later.setDate(later.getDate() + 7);
    renderPanel({ rows: [row({ key: 'b', title: 'Booking next week', at: later }), row()] });
    const headings = screen.getAllByText(/^(Upcoming|Today)$/).map((h) => h.textContent);
    expect(headings).toEqual(['Upcoming', 'Today']);
  });

  it('shows the empty text when there are no rows', () => {
    renderPanel({ rows: [] });
    expect(screen.getByText('Nothing here.')).toBeInTheDocument();
  });
});
