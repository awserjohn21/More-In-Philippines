// The sign-in from the MoreInLaw app waiting on /app/bridge, handed over by MilBridgeNavigator.
import { create } from 'zustand';
import type { BridgeRequest } from '../Auth/milBridge';

export type BridgeRequestState = {
  request: BridgeRequest | null;
  setRequest: (request: BridgeRequest | null) => void;
};

export const useBridgeRequestState = create<BridgeRequestState>((set) => ({
  request: null,
  setRequest: (request) => set({ request }),
}));
