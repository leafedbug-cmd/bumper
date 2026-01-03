/**
 * LocationManager.ts
 * Domain Layer - Core location tracking with Red Light logic
 * 
 * Singleton service managing GPS updates with battery-efficient throttling
 * and stationary detection using hysteresis loop
 */

import BackgroundGeolocation, {
  Location,
  Subscription,
  State,
} from 'react-native-background-geolocation';
import { LocationDataSource } from '../../data/datasources/location/LocationDataSource';

export interface LocationConfig {
  distanceFilter: number; // Minimum distance (meters) between updates
  desiredAccuracy: number; // GPS accuracy level
  stationaryRadius: number; // Radius for stationary detection
  stopTimeout: number; // Minutes before entering stationary state
}

export enum LocationState {
  MOVING = 'MOVING',
  STATIONARY = 'STATIONARY',
  RED_LIGHT = 'RED_LIGHT', // Detected stop at traffic light
  GHOST_MODE = 'GHOST_MODE',
}

export interface LocationManagerState {
  currentState: LocationState;
  lastLocation: Location | null;
  isTracking: boolean;
  nearbyUsersCount: number;
}

/**
 * Red Light Detection State Machine
 * Uses hysteresis to prevent rapid state transitions
 */
class RedLightDetector {
  private static readonly SPEED_THRESHOLD_KMH = 2; // Below 2km/h = stationary
  private static readonly STATIONARY_DURATION_MS = 5000; // 5 seconds threshold
  private static readonly MOVING_THRESHOLD_KMH = 5; // Above 5km/h = definitely moving

  private lowSpeedStartTime: number | null = null;
  private lastState: LocationState = LocationState.MOVING;

  /**
   * Process location update and determine state
   * Implements hysteresis: harder to enter RED_LIGHT, easier to exit
   */
  processUpdate(speed: number, timestamp: number): LocationState {
    const speedKmh = speed * 3.6; // Convert m/s to km/h

    switch (this.lastState) {
      case LocationState.MOVING:
        // Transition to potential stationary state
        if (speedKmh < RedLightDetector.SPEED_THRESHOLD_KMH) {
          if (!this.lowSpeedStartTime) {
            this.lowSpeedStartTime = timestamp;
          } else {
            const stationaryDuration = timestamp - this.lowSpeedStartTime;
            if (stationaryDuration >= RedLightDetector.STATIONARY_DURATION_MS) {
              this.lastState = LocationState.RED_LIGHT;
              console.log('[RedLight] Detected RED_LIGHT state');
            }
          }
        } else {
          // Speed increased, reset timer
          this.lowSpeedStartTime = null;
        }
        break;

      case LocationState.RED_LIGHT:
        // Exit red light state if speed increases (lower threshold for exit)
        if (speedKmh > RedLightDetector.MOVING_THRESHOLD_KMH) {
          this.lastState = LocationState.MOVING;
          this.lowSpeedStartTime = null;
          console.log('[RedLight] Exited RED_LIGHT state');
        }
        break;

      case LocationState.STATIONARY:
        // Similar exit logic
        if (speedKmh > RedLightDetector.MOVING_THRESHOLD_KMH) {
          this.lastState = LocationState.MOVING;
          this.lowSpeedStartTime = null;
        }
        break;
    }

    return this.lastState;
  }

  reset(): void {
    this.lowSpeedStartTime = null;
    this.lastState = LocationState.MOVING;
  }
}

export class LocationManager {
  private static instance: LocationManager;
  private locationDataSource: LocationDataSource;
  private redLightDetector: RedLightDetector;
  
  private currentState: LocationManagerState = {
    currentState: LocationState.MOVING,
    lastLocation: null,
    isTracking: false,
    nearbyUsersCount: 0,
  };

  private locationSubscription: Subscription | null = null;
  private queryInterval: NodeJS.Timeout | null = null;
  private userId: string | null = null;
  
  // Home zone for Ghost Mode
  private homeZone: { lat: number; lon: number; radius: number } | null = null;
  private isGhostModeEnabled = false;

  private constructor() {
    this.locationDataSource = new LocationDataSource();
    this.redLightDetector = new RedLightDetector();
  }

  static getInstance(): LocationManager {
    if (!LocationManager.instance) {
      LocationManager.instance = new LocationManager();
    }
    return LocationManager.instance;
  }

  /**
   * Initialize and configure background geolocation
   */
  async initialize(userId: string, config?: Partial<LocationConfig>): Promise<void> {
    this.userId = userId;

    const defaultConfig: LocationConfig = {
      distanceFilter: 10, // Update every 10 meters
      desiredAccuracy: BackgroundGeolocation.DESIRED_ACCURACY_HIGH,
      stationaryRadius: 25, // 25 meter radius for stationary detection
      stopTimeout: 5, // 5 minutes
      ...config,
    };

    await BackgroundGeolocation.ready({
      // Geolocation Config
      desiredAccuracy: defaultConfig.desiredAccuracy,
      distanceFilter: defaultConfig.distanceFilter,
      stationaryRadius: defaultConfig.stationaryRadius,
      
      // Activity Recognition
      stopTimeout: defaultConfig.stopTimeout,
      stopOnStationary: false, // Keep tracking even when stationary
      
      // Application config
      debug: __DEV__, // Debug mode in development
      logLevel: BackgroundGeolocation.LOG_LEVEL_VERBOSE,
      stopOnTerminate: false,
      startOnBoot: true,
      
      // HTTP / SQLite config (disable, we're using Firebase)
      url: undefined,
      autoSync: false,
      
      // Battery optimization
      preventSuspend: false,
      heartbeatInterval: 60, // Check every 60 seconds
      
      // iOS specific
      pausesLocationUpdatesAutomatically: false,
      locationAuthorizationRequest: 'Always',
      
      // Android specific
      foregroundService: true,
      notification: {
        title: 'JamTraffic Active',
        text: 'Discovering music nearby',
        sticky: true,
      },
    });

    // Enable presence tracking
    await this.locationDataSource.enablePresenceTracking(userId);

    console.log('[LocationManager] Initialized for user:', userId);
  }

  /**
   * Start location tracking
   */
  async startTracking(): Promise<void> {
    if (this.currentState.isTracking) {
      console.log('[LocationManager] Already tracking');
      return;
    }

    // Subscribe to location updates
    this.locationSubscription = BackgroundGeolocation.onLocation(
      this.handleLocationUpdate.bind(this),
      this.handleLocationError.bind(this)
    );

    // Subscribe to motion change events
    BackgroundGeolocation.onMotionChange(this.handleMotionChange.bind(this));

    // Start tracking
    const state = await BackgroundGeolocation.start();
    this.currentState.isTracking = true;

    console.log('[LocationManager] Tracking started:', state);
  }

  /**
   * Stop location tracking
   */
  async stopTracking(): Promise<void> {
    if (!this.currentState.isTracking) return;

    if (this.locationSubscription) {
      this.locationSubscription.remove();
      this.locationSubscription = null;
    }

    if (this.queryInterval) {
      clearInterval(this.queryInterval);
      this.queryInterval = null;
    }

    await BackgroundGeolocation.stop();
    
    // Remove user from map
    if (this.userId) {
      await this.locationDataSource.removeUserLocation(this.userId);
    }

    this.currentState.isTracking = false;
    this.redLightDetector.reset();

    console.log('[LocationManager] Tracking stopped');
  }

  /**
   * Handle location updates with Red Light detection
   */
  private async handleLocationUpdate(location: Location): Promise<void> {
    this.currentState.lastLocation = location;

    // Check Ghost Mode
    if (this.shouldEnableGhostMode(location)) {
      await this.enableGhostMode();
      return;
    }

    // Process through Red Light detector
    const detectedState = this.redLightDetector.processUpdate(
      location.coords.speed || 0,
      location.timestamp
    );

    this.currentState.currentState = detectedState;

    // Only broadcast location if not in Ghost Mode
    if (!this.isGhostModeEnabled && this.userId) {
      const isStationary = detectedState === LocationState.RED_LIGHT ||
                          detectedState === LocationState.STATIONARY;

      await this.locationDataSource.updateUserLocation(
        this.userId,
        {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
          speed: location.coords.speed || 0,
          accuracy: location.coords.accuracy,
          timestamp: location.timestamp,
        },
        isStationary
      );

      // Query nearby users ONLY when at red light (stationary)
      if (detectedState === LocationState.RED_LIGHT) {
        await this.queryNearbyUsers(location);
      }
    }
  }

  /**
   * Query nearby users when stationary
   */
  private async queryNearbyUsers(location: Location): Promise<void> {
    try {
      const nearbyUsers = await this.locationDataSource.getNearbyUsers(
        {
          lat: location.coords.latitude,
          lon: location.coords.longitude,
        },
        20 // 20 meter radius
      );

      // Filter out self
      const filteredUsers = nearbyUsers.filter(u => u.userId !== this.userId);
      
      this.currentState.nearbyUsersCount = filteredUsers.length;

      if (filteredUsers.length > 0) {
        console.log(`[LocationManager] Found ${filteredUsers.length} nearby users`);
        // Emit event for UI to update
        this.emitNearbyUsersEvent(filteredUsers);
      }
    } catch (error) {
      console.error('[LocationManager] Failed to query nearby users:', error);
    }
  }

  /**
   * Handle motion change events from native module
   */
  private handleMotionChange(event: any): void {
    console.log('[LocationManager] Motion change:', event.isMoving ? 'MOVING' : 'STATIONARY');
    
    if (!event.isMoving) {
      this.currentState.currentState = LocationState.STATIONARY;
    } else {
      this.currentState.currentState = LocationState.MOVING;
    }
  }

  /**
   * Handle location errors
   */
  private handleLocationError(error: any): void {
    console.error('[LocationManager] Location error:', error);
  }

  /**
   * Set home zone for automatic Ghost Mode
   */
  setHomeZone(lat: number, lon: number, radius: number = 100): void {
    this.homeZone = { lat, lon, radius };
    console.log('[LocationManager] Home zone set:', this.homeZone);
  }

  /**
   * Check if current location is within home zone
   */
  private shouldEnableGhostMode(location: Location): boolean {
    if (!this.homeZone) return false;

    const distance = this.calculateDistance(
      location.coords.latitude,
      location.coords.longitude,
      this.homeZone.lat,
      this.homeZone.lon
    );

    return distance <= this.homeZone.radius;
  }

  /**
   * Enable Ghost Mode - hide from map
   */
  async enableGhostMode(): Promise<void> {
    if (this.isGhostModeEnabled) return;

    this.isGhostModeEnabled = true;
    this.currentState.currentState = LocationState.GHOST_MODE;

    if (this.userId) {
      await this.locationDataSource.removeUserLocation(this.userId);
    }

    console.log('[LocationManager] Ghost Mode ENABLED');
  }

  /**
   * Disable Ghost Mode - reappear on map
   */
  async disableGhostMode(): Promise<void> {
    if (!this.isGhostModeEnabled) return;

    this.isGhostModeEnabled = false;
    this.currentState.currentState = LocationState.MOVING;

    console.log('[LocationManager] Ghost Mode DISABLED');
  }

  /**
   * Haversine distance calculation
   */
  private calculateDistance(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number
  ): number {
    const R = 6371e3;
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;

    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c;
  }

  /**
   * Get current state (for UI binding)
   */
  getState(): LocationManagerState {
    return { ...this.currentState };
  }

  /**
   * Event emitter for nearby users (implement with EventEmitter or RxJS)
   */
  private emitNearbyUsersEvent(users: any[]): void {
    // TODO: Implement event emission for UI updates
    // Can use EventEmitter, RxJS Subject, or React Context
  }

  /**
   * Battery-saving mode - reduce update frequency
   */
  async enableBatterySaver(): Promise<void> {
    await BackgroundGeolocation.setConfig({
      distanceFilter: 50, // Update every 50 meters instead of 10
      desiredAccuracy: BackgroundGeolocation.DESIRED_ACCURACY_MEDIUM,
      heartbeatInterval: 120, // Check every 2 minutes
    });
    console.log('[LocationManager] Battery saver mode enabled');
  }

  /**
   * Restore normal tracking mode
   */
  async disableBatterySaver(): Promise<void> {
    await BackgroundGeolocation.setConfig({
      distanceFilter: 10,
      desiredAccuracy: BackgroundGeolocation.DESIRED_ACCURACY_HIGH,
      heartbeatInterval: 60,
    });
    console.log('[LocationManager] Normal tracking mode restored');
  }
}

// Export singleton instance
export default LocationManager.getInstance();
