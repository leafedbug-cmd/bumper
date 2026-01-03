/**
 * useMusicSync.ts
 * Presentation Layer Hook - Manages music synchronization
 */

import { useState, useEffect, useCallback } from 'react';
import { MusicSyncService, SyncResult } from '@domain/services/MusicSyncService';
import { SpotifyDataSource } from '@data/datasources/music/SpotifyDataSource';
import { useAuthStore } from '../stores/authStore';

export const useMusicSync = () => {
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [syncTarget, setSyncTarget] = useState<string | null>(null);
  const { user } = useAuthStore();

  const [musicSyncService] = useState(() => {
    const spotifyDataSource = new SpotifyDataSource(async () => {
      // Token provider will be handled by AuthRepository
      return '';
    });
    return new MusicSyncService(spotifyDataSource);
  });

  // Start broadcasting playback state
  useEffect(() => {
    if (!user) return;

    const broadcastInterval = musicSyncService.startBroadcasting(user.uid, 3000);

    return () => {
      clearInterval(broadcastInterval);
    };
  }, [user, musicSyncService]);

  const syncWithUser = useCallback(async (targetUserId: string) => {
    setIsSyncing(true);
    setSyncTarget(targetUserId);

    try {
      const result = await musicSyncService.syncWithUser(targetUserId);
      setSyncResult(result);
      
      if (!result.success) {
        console.warn('Sync failed:', result);
      }
    } catch (error) {
      console.error('Sync error:', error);
      setSyncResult({
        success: false,
        latency_ms: 0,
        offset_applied_ms: 0,
        sync_accuracy_ms: 0,
      });
    } finally {
      setIsSyncing(false);
    }
  }, [musicSyncService]);

  const stopSync = useCallback(() => {
    musicSyncService.stopSyncMonitoring();
    setSyncTarget(null);
    setSyncResult(null);
  }, [musicSyncService]);

  const getSyncQuality = useCallback(() => {
    if (!syncResult) return 0;
    return musicSyncService.calculateSyncQuality(syncResult);
  }, [syncResult, musicSyncService]);

  return {
    isSyncing,
    syncResult,
    syncTarget,
    syncQuality: getSyncQuality(),
    syncWithUser,
    stopSync,
  };
};
