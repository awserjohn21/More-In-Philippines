import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
  },
  extractApiError: (err: any) => err?.message || 'Error',
}));

jest.mock('../../components/Utils/AlertContext', () => ({
  useAlert: () => ({ showAlert: jest.fn() }),
}));

jest.mock('../../components/SuperAdmin/LawyerCleanup/lawyerCleanupApi', () => ({
  lawyerCleanupApi: {
    getInactiveLawyers: jest.fn(),
    bulkDelete: jest.fn(),
  },
}));

import { InactiveLawyersList } from '../../components/SuperAdmin/LawyerCleanup/InactiveLawyersList';
import { lawyerCleanupApi } from '../../components/SuperAdmin/LawyerCleanup/lawyerCleanupApi';

describe('InactiveLawyersList', () => {
  const mockLawyers = [
    {
      user_id: 1,
      npub: 'npub1inactive1',
      approval_status: 'pending',
      full_name: 'Jane Doe',
      created_at: '2026-01-01T00:00:00Z',
      last_login_at: null,
      last_activity_at: '2026-01-01T00:00:00Z',
      inactive_days: 100,
    },
    {
      user_id: 2,
      npub: 'npub1inactive2',
      approval_status: 'rejected',
      full_name: 'John Smith',
      created_at: '2026-01-01T00:00:00Z',
      last_login_at: null,
      last_activity_at: '2026-01-01T00:00:00Z',
      inactive_days: 110,
    },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    (lawyerCleanupApi.getInactiveLawyers as jest.Mock).mockResolvedValue({
      data: mockLawyers,
    });
  });

  it('renders the inactivity window input and fetches lawyers list', async () => {
    render(<InactiveLawyersList />);

    expect(screen.getByLabelText(/Inactivity Window/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('npub1inactive1')).toBeInTheDocument();
      expect(screen.getByText('npub1inactive2')).toBeInTheDocument();
    });
  });

  it('handles selecting and opening delete confirmation modal', async () => {
    render(<InactiveLawyersList />);

    await waitFor(() => {
      expect(screen.getByText('npub1inactive1')).toBeInTheDocument();
    });

    const checkboxes = screen.getAllByRole('checkbox');
    // Select first lawyer row
    fireEvent.click(checkboxes[1]);

    const deleteBtn = screen.getByRole('button', { name: /Delete 1 selected/i });
    expect(deleteBtn).not.toBeDisabled();

    fireEvent.click(deleteBtn);

    expect(screen.getByText(/Confirm Irreversible Action/i)).toBeInTheDocument();
  });
});
