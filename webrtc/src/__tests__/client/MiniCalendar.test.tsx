import { render, screen } from '@testing-library/react';
import MiniCalendar from '../../components/Client/Calendar/MiniCalendar';

describe('MiniCalendar', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 10, 9, 12, 0)); // Mon Nov 9 2026; Nov 1 is a Sunday
  });
  afterEach(() => jest.useRealTimers());

  const allGreen = () => 'green' as const;

  it('draws six rows by default, including the next month’s first days', () => {
    render(<MiniCalendar selectedDate={null} onSelectDate={jest.fn()} getDayAvailability={allGreen} />);
    // Nov 1 and Dec 1 are both on screen.
    expect(screen.getAllByText('1')).toHaveLength(2);
  });

  it('in compact mode draws only the month’s own days', () => {
    render(<MiniCalendar compact selectedDate={null} onSelectDate={jest.fn()} getDayAvailability={allGreen} />);
    expect(screen.getAllByText('1')).toHaveLength(1);
    expect(screen.getByText('30')).toBeInTheDocument();
  });

  it('keeps a dot on every day by default', () => {
    render(<MiniCalendar selectedDate={null} onSelectDate={jest.fn()} getDayAvailability={allGreen} />);
    expect(screen.getAllByTestId('day-dot-green')).toHaveLength(30);
  });

  it('in compact mode drops the green dot but keeps the yellow and red ones', () => {
    const tone = (d: Date) => (d.getDate() === 12 ? 'yellow' : d.getDate() === 13 ? 'red' : 'green');
    render(<MiniCalendar compact selectedDate={null} onSelectDate={jest.fn()} getDayAvailability={tone} />);
    expect(screen.queryAllByTestId('day-dot-green')).toHaveLength(0);
    expect(screen.getAllByTestId('day-dot-yellow')).toHaveLength(1);
    expect(screen.getAllByTestId('day-dot-red')).toHaveLength(1);
  });

  it('in compact mode jumps to the month of a selected date', () => {
    render(
      <MiniCalendar
        compact
        selectedDate={new Date(2026, 11, 8)}
        onSelectDate={jest.fn()}
        getDayAvailability={allGreen}
      />,
    );
    expect(screen.getByText(/December 2026/)).toBeInTheDocument();
  });

  it('calls onSelectDate for an upcoming day and ignores a past one', () => {
    const onSelect = jest.fn();
    render(<MiniCalendar compact selectedDate={null} onSelectDate={onSelect} getDayAvailability={allGreen} />);
    screen.getByText('5').click(); // Nov 5 is before today
    expect(onSelect).not.toHaveBeenCalled();
    screen.getByText('16').click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect((onSelect.mock.calls[0][0] as Date).getDate()).toBe(16);
  });
});
