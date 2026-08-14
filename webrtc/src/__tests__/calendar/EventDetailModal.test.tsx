import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EventDetailModal from '../../components/Calendar/EventDetailModal';

afterEach(cleanup);

const START = new Date(Date.UTC(2026, 7, 3, 9, 0));
const END = new Date(Date.UTC(2026, 7, 3, 10, 30));

describe('EventDetailModal', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <EventDetailModal open={false} title="Hidden" start={START} end={END} onClose={jest.fn()} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the title, description and UTC time range', () => {
    render(
      <EventDetailModal
        open
        title="Court hearing"
        description="Bring the signed affidavit."
        start={START}
        end={END}
        onClose={jest.fn()}
      />
    );

    expect(screen.getByText('Court hearing')).toBeInTheDocument();
    expect(screen.getByText('Bring the signed affidavit.')).toBeInTheDocument();
    // Rendered with UTC getters to match the calendar's own timeZone: "UTC" display, so this
    // assertion must not depend on the machine's local zone.
    expect(screen.getByText('Mon, Aug 3, 2026 · 9:00 AM – 10:30 AM')).toBeInTheDocument();
  });

  it('falls back to a placeholder when there is no description', () => {
    render(<EventDetailModal open title="Untitled" start={START} end={END} onClose={jest.fn()} />);
    expect(screen.getByText('No description provided.')).toBeInTheDocument();
  });

  it('collapses a zero-duration event (e.g. a ticket due date) to a single instant', () => {
    render(<EventDetailModal open title="Due" start={START} end={START} onClose={jest.fn()} />);
    expect(screen.getByText('Mon, Aug 3, 2026 · 9:00 AM')).toBeInTheDocument();
  });

  it('hides Edit and Delete on read-only views, and wires them when provided', async () => {
    const onEdit = jest.fn();
    const onDelete = jest.fn();

    const { rerender } = render(
      <EventDetailModal open title="Read only" start={START} end={END} onClose={jest.fn()} />
    );
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    rerender(
      <EventDetailModal
        open
        title="Editable"
        start={START}
        end={END}
        onEdit={onEdit}
        onDelete={onDelete}
        onClose={jest.fn()}
      />
    );

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('renders metadata rows', () => {
    render(
      <EventDetailModal
        open
        title="Ticket"
        start={START}
        end={END}
        meta={[
          { label: 'Severity', value: 'critical' },
          { label: 'Status', value: 'ongoing' },
        ]}
        onClose={jest.fn()}
      />
    );

    expect(screen.getByText('Severity')).toBeInTheDocument();
    expect(screen.getByText('critical')).toBeInTheDocument();
    expect(screen.getByText('ongoing')).toBeInTheDocument();
  });

  it('treats a title containing markup as text, never as HTML', () => {
    render(
      <EventDetailModal open title='<img src=x onerror="alert(1)">' start={START} end={END} onClose={jest.fn()} />
    );

    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });
});
