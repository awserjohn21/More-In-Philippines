import api from '../../Utils/apiClient';
import { InactiveLawyer } from './types';

export const lawyerCleanupApi = {
  getInactiveLawyers: (days?: number) => 
    api.get<InactiveLawyer[]>('/api/superadmin/lawyer_cleanup', { 
      params: { days } 
    }),

  bulkDelete: (npubs: string[], days?: number) => 
    api.post('/api/superadmin/lawyer_cleanup/bulk_delete', { npubs, days })
};