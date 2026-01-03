/**
 * SpotifyDataSource.ts
 * Data Layer - Handles Spotify API interactions
 */

import axios, { AxiosInstance } from 'axios';

export interface SpotifyTrack {
  id: string;
  name: string;
  artist: string;
  album: string;
  albumArt: string;
  duration_ms: number;
  uri: string;
}

export interface PlaybackState {
  track: SpotifyTrack;
  progress_ms: number;
  is_playing: boolean;
  timestamp: number; // Server timestamp when fetched
}

export interface QueueItem {
  track: SpotifyTrack;
  position: number;
}

export class SpotifyDataSource {
  private axiosInstance: AxiosInstance;
  private baseURL = 'https://api.spotify.com/v1';

  constructor(private getAccessToken: () => Promise<string>) {
    this.axiosInstance = axios.create({
      baseURL: this.baseURL,
      timeout: 10000,
    });

    // Interceptor to inject fresh access token
    this.axiosInstance.interceptors.request.use(async (config) => {
      const token = await this.getAccessToken();
      config.headers.Authorization = `Bearer ${token}`;
      return config;
    });
  }

  /**
   * Fetch current playback state with server timestamp
   */
  async getCurrentPlayback(): Promise<PlaybackState | null> {
    try {
      const response = await this.axiosInstance.get('/me/player');
      
      if (response.status === 204 || !response.data) {
        return null; // No active playback
      }

      const data = response.data;
      const track: SpotifyTrack = {
        id: data.item.id,
        name: data.item.name,
        artist: data.item.artists.map((a: any) => a.name).join(', '),
        album: data.item.album.name,
        albumArt: data.item.album.images[0]?.url || '',
        duration_ms: data.item.duration_ms,
        uri: data.item.uri,
      };

      return {
        track,
        progress_ms: data.progress_ms,
        is_playing: data.is_playing,
        timestamp: Date.now(), // Client timestamp when fetched
      };
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        throw new Error('SPOTIFY_TOKEN_EXPIRED');
      }
      throw error;
    }
  }

  /**
   * Fetch user's queue (Up Next)
   */
  async getQueue(): Promise<QueueItem[]> {
    try {
      const response = await this.axiosInstance.get('/me/player/queue');
      
      const queue: QueueItem[] = response.data.queue.map(
        (item: any, index: number) => ({
          track: {
            id: item.id,
            name: item.name,
            artist: item.artists.map((a: any) => a.name).join(', '),
            album: item.album.name,
            albumArt: item.album.images[0]?.url || '',
            duration_ms: item.duration_ms,
            uri: item.uri,
          },
          position: index,
        })
      );

      return queue;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        throw new Error('SPOTIFY_TOKEN_EXPIRED');
      }
      throw error;
    }
  }

  /**
   * Seek to specific position in track
   */
  async seekToPosition(positionMs: number): Promise<void> {
    try {
      await this.axiosInstance.put('/me/player/seek', null, {
        params: { position_ms: Math.round(positionMs) },
      });
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        throw new Error('SPOTIFY_TOKEN_EXPIRED');
      }
      throw error;
    }
  }

  /**
   * Play a specific track with optional position
   */
  async playTrack(trackUri: string, positionMs: number = 0): Promise<void> {
    try {
      await this.axiosInstance.put('/me/player/play', {
        uris: [trackUri],
        position_ms: Math.round(positionMs),
      });
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        throw new Error('SPOTIFY_TOKEN_EXPIRED');
      }
      throw error;
    }
  }

  /**
   * Get user's profile data
   */
  async getUserProfile(): Promise<{ id: string; display_name: string; images: string[] }> {
    try {
      const response = await this.axiosInstance.get('/me');
      return {
        id: response.data.id,
        display_name: response.data.display_name,
        images: response.data.images.map((img: any) => img.url),
      };
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        throw new Error('SPOTIFY_TOKEN_EXPIRED');
      }
      throw error;
    }
  }
}
