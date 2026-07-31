import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Table, TableHead, TableRow, TableCell, TableBody, Checkbox,
  Button, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Skeleton
} from '@mui/material';
import { lawyerCleanupApi } from './lawyerCleanupApi';
import { InactiveLawyer } from './types';
import { extractApiError } from '../../Utils/apiClient';
import { useAlert } from '../../Utils/AlertContext';

export const InactiveLawyersList: React.FC = () => {
  const [lawyers, setLawyers] = useState<InactiveLawyer[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<number>(90);
  
  // The plan specifically asked for a Set<string> for selected npubs
  const [selectedNpubs, setSelectedNpubs] = useState<Set<string>>(new Set());
  
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const { showAlert } = useAlert();
  const cancelledRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSelectedNpubs(new Set()); // Reset selection on new fetch

    try {
      const response = await lawyerCleanupApi.getInactiveLawyers(days);
      if (!cancelledRef.current) setLawyers(response.data);
    } catch (err: unknown) {
      if (!cancelledRef.current) setError(extractApiError(err));
    } finally {
      if (!cancelledRef.current) setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    cancelledRef.current = false;
    load();
    return () => { cancelledRef.current = true; };
  }, [load]);

  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedNpubs(new Set(lawyers.map(l => l.npub)));
    } else {
      setSelectedNpubs(new Set());
    }
  };

  const handleSelectOne = (npub: string) => {
    setSelectedNpubs(prev => {
      const next = new Set(prev);
      if (next.has(npub)) {
        next.delete(npub);
      } else {
        next.add(npub);
      }
      return next;
    });
  };

  const handleBulkDelete = async () => {
    try {
      await lawyerCleanupApi.bulkDelete(Array.from(selectedNpubs), days);
      showAlert(`Successfully deleted ${selectedNpubs.size} accounts.`, 'success');
      setIsConfirmOpen(false);
      load(); // Refetch from server as required by the plan
    } catch (err: unknown) {
      showAlert(extractApiError(err), 'danger');
      setIsConfirmOpen(false);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: '16px', marginBottom: '16px' }}>
        <TextField 
          type="number" 
          label="Inactivity Window (Days)"
          inputProps={{ min: 30 }} // Matches MIN_INACTIVE_DAYS
          value={days}
          onChange={(e) => setDays(Math.max(30, parseInt(e.target.value) || 30))}
        />
        <Button 
          variant="contained" 
          color="error" 
          disabled={selectedNpubs.size === 0}
          onClick={() => setIsConfirmOpen(true)}
        >
          Delete {selectedNpubs.size} selected
        </Button>
      </div>

      {loading ? (
        <Skeleton variant="rectangular" width="100%" height={400} />
      ) : error ? (
        <div style={{ color: 'red' }}>{error}</div>
      ) : (
        <Table>
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox">
                <Checkbox 
                  indeterminate={selectedNpubs.size > 0 && selectedNpubs.size < lawyers.length}
                  checked={lawyers.length > 0 && selectedNpubs.size === lawyers.length}
                  onChange={handleSelectAll}
                />
              </TableCell>
              <TableCell>NPUB</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Inactive Days</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {lawyers.map((l) => (
              <TableRow key={l.user_id}>
                <TableCell padding="checkbox">
                  <Checkbox 
                    checked={selectedNpubs.has(l.npub)}
                    onChange={() => handleSelectOne(l.npub)}
                  />
                </TableCell>
                <TableCell>{l.npub}</TableCell>
                <TableCell>{l.approval_status}</TableCell>
                <TableCell>{l.inactive_days}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={isConfirmOpen} onClose={() => setIsConfirmOpen(false)}>
        <DialogTitle>Confirm Irreversible Action</DialogTitle>
        <DialogContent>
          You are about to permanently delete {selectedNpubs.size} inactive lawyer accounts. 
          This action is irreversible. Are you sure?
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIsConfirmOpen(false)}>Cancel</Button>
          <Button color="error" onClick={handleBulkDelete}>Confirm Delete</Button>
        </DialogActions>
      </Dialog>
    </div>
  );
};