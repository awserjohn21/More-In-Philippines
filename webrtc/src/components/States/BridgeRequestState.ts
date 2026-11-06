// The sign-in from the MoreInLaw app waiting on /app/bridge, handed over by VdBridgeNavigator.
import { create } from 'zustand';
import type { BridgeRequest } from '../Auth/vdBridge';

export type BridgeRequestState = {
  request: BridgeRequest | null;
  setRequest: (request: BridgeRequest | null) => void;
};

export const useBridgeRequestState = create<BridgeRequestState>((set) => ({
  request: null,
  setRequest: (request) => set({ request }),
}));
