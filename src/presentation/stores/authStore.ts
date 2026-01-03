/**
 * authStore.ts
 * Zustand store for authentication state
 */

import { create } from 'zustand';
import { AuthService } from '@domain/services/AuthService';

interface AuthUser {
  uid: string;
  email: string;
  spotifyUserId: string;
  displayName?: string;
}

interface AuthState {
  user: AuthUser | null;
  isLoading: boolean;
  error: string | null;
  
  signIn: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  checkAuth: () => void;
}

const authService = new AuthService();

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isLoading: false,
  error: null,

  signIn: async (email: string, password: string) => {
    set({ isLoading: true, error: null });
    try {
      const user = await authService.signIn({ email, password });
      set({ user, isLoading: false });
    } catch (error: any) {
      set({ error: error.message, isLoading: false });
    }
  },

  register: async (email: string, password: string) => {
    set({ isLoading: true, error: null });
    try {
      const user = await authService.register({ email, password });
      set({ user, isLoading: false });
    } catch (error: any) {
      set({ error: error.message, isLoading: false });
    }
  },

  signOut: async () => {
    set({ isLoading: true });
    try {
      await authService.signOut();
      set({ user: null, isLoading: false });
    } catch (error: any) {
      set({ error: error.message, isLoading: false });
    }
  },

  checkAuth: () => {
    const currentUser = authService.getCurrentUser();
    if (currentUser) {
      set({ user: currentUser });
    }
  },
}));
