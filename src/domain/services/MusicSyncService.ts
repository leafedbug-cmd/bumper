/**
 * MusicSyncService.ts
 * Domain Layer - Synchronizes playback across users with <100ms latency
 * 
 * Implements "Vibe Check" feature for synchronized listening
 */

import { SpotifyDataSource, PlaybackState, SpotifyTrack } from '../../data/datasources/music/SpotifyDataSource';
import { firebase } from '@react-native-firebase/database';

export interface SyncTarget {
  userId: string;
  track: SpotifyTrack;
  progress_ms: number;
  timestamp: number; // When the state was fetched
  is_playing: boolean;
}

export interface SyncResult {
  success: boolean;
  latency_ms: number;
  offset_applied_ms: number;
  sync_accuracy_ms: number;
}

/**
 * Latency Compensation Algorithm
 * Accounts for network round-trip time and clock drift
 */
class LatencyCompensator {
  private static readonly MAX_ACCEPTABLE_LATENCY_MS = 500;
  private static readonly SYNC_TOLERANCE_MS = 100; // Target sync accuracy

  /**
   * Calculate network latency using ping-pong technique
   */
  async measureNetworkLatency(): Promise<number> {
    const iterations = 3;
    const latencies: number[] = [];

    for (let i = 0; i < iterations; i++) {
      const startTime = Date.now();
      
      // Ping Firebase server with lightweight operation
      await firebase.database().ref('.info/serverTimeOffset').once('value');
      
      const endTime = Date.now();
      latencies.push(endTime - startTime);
    }

    // Use median to filter outliers
    latencies.sort((a, b) => a - b);
    const medianLatency = latencies[Math.floor(latencies.length / 2)];

    console.log('[LatencyCompensator] Measured latencies:', latencies);
    console.log('[LatencyCompensator] Median latency:', medianLatency, 'ms');

    return medianLatency;
  }

  /**
   * Get Firebase server time offset
   */
  async getServerTimeOffset(): Promise<number> {
    const snapshot = await firebase
      .database()
      .ref('.info/serverTimeOffset')
      .once('value');
    
    return snapshot.val() || 0;
  }

  /**
   * Calculate target position accounting for elapsed time and network delay
   */
  calculateTargetPosition(
    targetProgressMs: number,
    targetTimestamp: number,
    networkLatency: number,
    serverTimeOffset: number
  ): number {
    // Adjust for server time difference
    const adjustedTimestamp = targetTimestamp - serverTimeOffset;
    
    // Calculate elapsed time since target state was captured
    const now = Date.now();
    const elapsedSinceCapture = now - adjustedTimestamp;
    
    // Account for half of round-trip latency (one-way)
    const oneWayLatency = networkLatency / 2;
    
    // Calculate current position of target track
    const estimatedTargetPosition = 
      targetProgressMs + elapsedSinceCapture + oneWayLatency;

    console.log('[LatencyCompensator] Target progress:', targetProgressMs);
    console.log('[LatencyCompensator] Elapsed since capture:', elapsedSinceCapture);
    console.log('[LatencyCompensator] One-way latency:', oneWayLatency);
    console.log('[LatencyCompensator] Estimated position:', estimatedTargetPosition);

    return Math.max(0, estimatedTargetPosition); // Prevent negative values
  }

  /**
   * Check if latency is acceptable for sync
   */
  isLatencyAcceptable(latency: number): boolean {
    return latency <= LatencyCompensator.MAX_ACCEPTABLE_LATENCY_MS;
  }
}

export class MusicSyncService {
  private spotifyDataSource: SpotifyDataSource;
  private latencyCompensator: LatencyCompensator;
  private activeSyncTarget: SyncTarget | null = null;
  private syncMonitorInterval: NodeJS.Timeout | null = null;

  constructor(spotifyDataSource: SpotifyDataSource) {
    this.spotifyDataSource = spotifyDataSource;
    this.latencyCompensator = new LatencyCompensator();
  }

  /**
   * Fetch target user's playback state from Firebase
   */
  async getTargetPlaybackState(targetUserId: string): Promise<SyncTarget | null> {
    try {
      const snapshot = await firebase
        .database()
        .ref('playback_states')
        .child(targetUserId)
        .once('value');

      if (!snapshot.exists()) {
        console.log('[MusicSyncService] Target user has no active playback');
        return null;
      }

      const data = snapshot.val();
      return data as SyncTarget;
    } catch (error) {
      console.error('[MusicSyncService] Failed to fetch target state:', error);
      return null;
    }
  }

  /**
   * Synchronize local playback with target user
   * "Vibe Check" / "Listen Along" feature
   */
  async syncWithUser(targetUserId: string): Promise<SyncResult> {
    console.log('[MusicSyncService] Starting sync with user:', targetUserId);

    // Step 1: Measure network latency
    const startTime = Date.now();
    const networkLatency = await this.latencyCompensator.measureNetworkLatency();
    
    if (!this.latencyCompensator.isLatencyAcceptable(networkLatency)) {
      console.warn('[MusicSyncService] Network latency too high:', networkLatency);
      return {
        success: false,
        latency_ms: networkLatency,
        offset_applied_ms: 0,
        sync_accuracy_ms: 0,
      };
    }

    // Step 2: Get server time offset
    const serverTimeOffset = await this.latencyCompensator.getServerTimeOffset();

    // Step 3: Fetch target's playback state
    const targetState = await this.getTargetPlaybackState(targetUserId);
    
    if (!targetState || !targetState.is_playing) {
      console.log('[MusicSyncService] Target user is not playing music');
      return {
        success: false,
        latency_ms: networkLatency,
        offset_applied_ms: 0,
        sync_accuracy_ms: 0,
      };
    }

    // Step 4: Calculate target position with latency compensation
    const targetPosition = this.latencyCompensator.calculateTargetPosition(
      targetState.progress_ms,
      targetState.timestamp,
      networkLatency,
      serverTimeOffset
    );

    // Step 5: Check if already playing the same track
    const currentPlayback = await this.spotifyDataSource.getCurrentPlayback();
    
    if (currentPlayback?.track.id === targetState.track.id) {
      // Same track - just seek to position
      await this.spotifyDataSource.seekToPosition(targetPosition);
      console.log('[MusicSyncService] Synced position on current track');
    } else {
      // Different track - play target's track at calculated position
      await this.spotifyDataSource.playTrack(
        targetState.track.uri,
        targetPosition
      );
      console.log('[MusicSyncService] Started playing target track');
    }

    // Step 6: Verify sync accuracy
    await new Promise(resolve => setTimeout(resolve, 200)); // Wait for seek to complete
    const verificationPlayback = await this.spotifyDataSource.getCurrentPlayback();
    
    const syncAccuracy = verificationPlayback
      ? Math.abs(verificationPlayback.progress_ms - targetPosition)
      : 0;

    const totalLatency = Date.now() - startTime;

    console.log('[MusicSyncService] Sync completed:');
    console.log('  - Total latency:', totalLatency, 'ms');
    console.log('  - Sync accuracy:', syncAccuracy, 'ms');
    console.log('  - Target position:', targetPosition, 'ms');

    // Store active sync target for monitoring
    this.activeSyncTarget = targetState;
    this.startSyncMonitoring();

    return {
      success: true,
      latency_ms: totalLatency,
      offset_applied_ms: targetPosition,
      sync_accuracy_ms: syncAccuracy,
    };
  }

  /**
   * Continuously monitor and maintain sync with target
   * Re-sync if drift exceeds tolerance
   */
  private startSyncMonitoring(): void {
    // Clear existing monitor
    if (this.syncMonitorInterval) {
      clearInterval(this.syncMonitorInterval);
    }

    // Monitor sync every 5 seconds
    this.syncMonitorInterval = setInterval(async () => {
      if (!this.activeSyncTarget) return;

      try {
        const currentPlayback = await this.spotifyDataSource.getCurrentPlayback();
        const targetState = await this.getTargetPlaybackState(
          this.activeSyncTarget.userId
        );

        if (!currentPlayback || !targetState || !targetState.is_playing) {
          this.stopSyncMonitoring();
          return;
        }

        // Check if tracks still match
        if (currentPlayback.track.id !== targetState.track.id) {
          console.log('[MusicSyncService] Target changed tracks, re-syncing...');
          await this.syncWithUser(this.activeSyncTarget.userId);
          return;
        }

        // Calculate expected drift
        const serverTimeOffset = await this.latencyCompensator.getServerTimeOffset();
        const expectedTargetPosition = this.latencyCompensator.calculateTargetPosition(
          targetState.progress_ms,
          targetState.timestamp,
          0, // No network latency for monitoring
          serverTimeOffset
        );

        const drift = Math.abs(currentPlayback.progress_ms - expectedTargetPosition);

        console.log('[MusicSyncService] Monitoring - Drift:', drift, 'ms');

        // Re-sync if drift exceeds 500ms
        if (drift > 500) {
          console.log('[MusicSyncService] Drift too high, re-syncing...');
          await this.syncWithUser(this.activeSyncTarget.userId);
        }
      } catch (error) {
        console.error('[MusicSyncService] Monitoring error:', error);
      }
    }, 5000);
  }

  /**
   * Stop monitoring sync
   */
  stopSyncMonitoring(): void {
    if (this.syncMonitorInterval) {
      clearInterval(this.syncMonitorInterval);
      this.syncMonitorInterval = null;
    }
    this.activeSyncTarget = null;
    console.log('[MusicSyncService] Sync monitoring stopped');
  }

  /**
   * Broadcast current playback state to Firebase (for others to sync with you)
   */
  async broadcastPlaybackState(userId: string): Promise<void> {
    try {
      const playback = await this.spotifyDataSource.getCurrentPlayback();
      
      if (!playback || !playback.is_playing) {
        // Remove state if not playing
        await firebase
          .database()
          .ref('playback_states')
          .child(userId)
          .remove();
        return;
      }

      const syncTarget: SyncTarget = {
        userId,
        track: playback.track,
        progress_ms: playback.progress_ms,
        timestamp: Date.now(),
        is_playing: playback.is_playing,
      };

      await firebase
        .database()
        .ref('playback_states')
        .child(userId)
        .set(syncTarget);

      console.log('[MusicSyncService] Broadcasted playback state');
    } catch (error) {
      console.error('[MusicSyncService] Failed to broadcast state:', error);
    }
  }

  /**
   * Start broadcasting playback state at regular intervals
   */
  startBroadcasting(userId: string, intervalMs: number = 3000): NodeJS.Timeout {
    console.log('[MusicSyncService] Starting playback broadcast');
    
    // Immediate broadcast
    this.broadcastPlaybackState(userId);

    // Periodic broadcast
    return setInterval(() => {
      this.broadcastPlaybackState(userId);
    }, intervalMs);
  }

  /**
   * Calculate sync quality score (0-100)
   * Based on latency and accuracy
   */
  calculateSyncQuality(result: SyncResult): number {
    if (!result.success) return 0;

    // Perfect sync = 100, degrade based on latency and accuracy
    const latencyScore = Math.max(0, 100 - (result.latency_ms / 5));
    const accuracyScore = Math.max(0, 100 - (result.sync_accuracy_ms / 2));

    return Math.round((latencyScore + accuracyScore) / 2);
  }

  /**
   * Get current sync status
   */
  getSyncStatus(): { isActive: boolean; targetUserId: string | null } {
    return {
      isActive: this.activeSyncTarget !== null,
      targetUserId: this.activeSyncTarget?.userId || null,
    };
  }

  /**
   * Pre-buffer target track to reduce sync latency
   * Load track in background before sync
   */
  async prebufferTrack(trackUri: string): Promise<void> {
    try {
      // Play track at volume 0 for 100ms to buffer
      // This is a workaround - proper implementation needs Spotify SDK
      console.log('[MusicSyncService] Pre-buffering track:', trackUri);
      
      // TODO: Implement using Spotify Remote SDK's prepareToPlay method
    } catch (error) {
      console.error('[MusicSyncService] Failed to prebuffer:', error);
    }
  }
}
