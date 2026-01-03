/**
 * useLocationTracking.ts
 * Presentation Layer Hook - Manages location tracking state
 */

import { useEffect, useState } from 'react';
import LocationManager, { LocationState, LocationManagerState } from '@domain/services/LocationManager';
import { useAuthStore } from '../stores/authStore';

export const useLocationTracking = () => {
  const [locationState, setLocationState] = useState<LocationManagerState>(
    LocationManager.getState()
  );
  const { user } = useAuthStore();

  useEffect(() => {
    if (!user) return;

    // Initialize location manager
    const initLocation = async () => {
      try {
        await LocationManager.initialize(user.uid);
        await LocationManager.startTracking();
      } catch (error) {
        console.error('Failed to start location tracking:', error);
      }
    };

    initLocation();

    // Poll state updates (in production, use event emitter)
    const interval = setInterval(() => {
      setLocationState(LocationManager.getState());
    }, 1000);

    return () => {
      clearInterval(interval);
      LocationManager.stopTracking();
    };
  }, [user]);

  const toggleGhostMode = async () => {
    if (locationState.currentState === LocationState.GHOST_MODE) {
      await LocationManager.disableGhostMode();
    } else {
      await LocationManager.enableGhostMode();
    }
    setLocationState(LocationManager.getState());
  };

  const setHomeZone = (lat: number, lon: number, radius: number) => {
    LocationManager.setHomeZone(lat, lon, radius);
  };

  const toggleBatterySaver = async (enable: boolean) => {
    if (enable) {
      await LocationManager.enableBatterySaver();
    } else {
      await LocationManager.disableBatterySaver();
    }
  };

  return {
    locationState,
    isTracking: locationState.isTracking,
    currentState: locationState.currentState,
    nearbyUsersCount: locationState.nearbyUsersCount,
    toggleGhostMode,
    setHomeZone,
    toggleBatterySaver,
  };
};
