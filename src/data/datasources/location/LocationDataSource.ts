/**
 * LocationDataSource.ts
 * Data Layer - Handles raw location data operations
 */

import { firebase } from '@react-native-firebase/database';
import { geohashForLocation } from 'geofire-common';

export interface LocationData {
  userId: string;
  latitude: number;
  longitude: number;
  geohash: string;
  speed: number;
  timestamp: number;
  isStationary: boolean;
}

export interface LocationUpdate {
  latitude: number;
  longitude: number;
  speed: number;
  accuracy: number;
  timestamp: number;
}

export class LocationDataSource {
  private databaseRef = firebase.database().ref();

  /**
   * Store user location with geohash for efficient querying
   * Precision 7 = ~153m, Precision 8 = ~19m (optimal for 10-20m queries)
   */
  async updateUserLocation(
    userId: string,
    location: LocationUpdate,
    isStationary: boolean
  ): Promise<void> {
    const geohash = geohashForLocation(
      [location.latitude, location.longitude],
      8 // High precision for tight radius queries
    );

    const locationData: LocationData = {
      userId,
      latitude: location.latitude,
      longitude: location.longitude,
      geohash,
      speed: location.speed,
      timestamp: location.timestamp,
      isStationary,
    };

    // Use separate path for ephemeral location data (auto-cleanup)
    await this.databaseRef
      .child('locations')
      .child(userId)
      .set({
        ...locationData,
        // Add Firebase Server Timestamp for accurate timing
        lastUpdate: firebase.database.ServerValue.TIMESTAMP,
      });
  }

  /**
   * Remove user location when going offline or ghost mode
   */
  async removeUserLocation(userId: string): Promise<void> {
    await this.databaseRef.child('locations').child(userId).remove();
  }

  /**
   * Query nearby users using geohash prefix matching
   * Returns array of location data within specified radius
   */
  async getNearbyUsers(
    center: { lat: number; lon: number },
    radiusMeters: number = 20
  ): Promise<LocationData[]> {
    // Calculate geohash query bounds for radius
    const bounds = this.getGeohashRange(center, radiusMeters);
    
    const snapshot = await this.databaseRef
      .child('locations')
      .orderByChild('geohash')
      .startAt(bounds.lower)
      .endAt(bounds.upper)
      .once('value');

    if (!snapshot.exists()) return [];

    const locations: LocationData[] = [];
    snapshot.forEach((child) => {
      const data = child.val() as LocationData;
      // Post-filter for exact distance (geohash is approximate)
      const distance = this.calculateDistance(
        center.lat,
        center.lon,
        data.latitude,
        data.longitude
      );
      
      if (distance <= radiusMeters) {
        locations.push(data);
      }
    });

    return locations;
  }

  /**
   * Haversine distance calculation for post-filtering
   */
  private calculateDistance(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number
  ): number {
    const R = 6371e3; // Earth radius in meters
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
   * Calculate geohash range for radius query
   * Simplified - use geofire-common's geohashQueryBounds for production
   */
  private getGeohashRange(
    center: { lat: number; lon: number },
    radiusMeters: number
  ): { lower: string; upper: string } {
    // For precision 8, approximate bounds
    const baseHash = geohashForLocation([center.lat, center.lon], 7);
    return {
      lower: baseHash,
      upper: baseHash + '~', // Tilde is highest ASCII char for range
    };
  }

  /**
   * Set up presence system - auto-remove location on disconnect
   */
  async enablePresenceTracking(userId: string): Promise<void> {
    const userLocationRef = this.databaseRef.child('locations').child(userId);
    
    // Remove location data when user disconnects
    await userLocationRef.onDisconnect().remove();
  }
}
