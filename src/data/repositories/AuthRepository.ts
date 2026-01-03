/**
 * AuthRepository.ts
 * Data Layer - Handles authentication state and token management
 */

import auth from '@react-native-firebase/auth';
import * as Keychain from 'react-native-keychain';
import { authorize, refresh, AuthorizeResult } from 'react-native-app-auth';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // Unix timestamp
}

export interface UserAuth {
  firebaseUid: string;
  spotifyUserId: string;
  email: string;
}

const SPOTIFY_CONFIG = {
  issuer: 'https://accounts.spotify.com',
  clientId: process.env.SPOTIFY_CLIENT_ID || '',
  redirectUrl: 'jamtraffic://spotify-callback',
  scopes: [
    'user-read-playback-state',
    'user-modify-playback-state',
    'user-read-currently-playing',
    'user-read-recently-played',
    'streaming',
  ],
  serviceConfiguration: {
    authorizationEndpoint: 'https://accounts.spotify.com/authorize',
    tokenEndpoint: 'https://accounts.spotify.com/api/token',
  },
};

export class AuthRepository {
  private tokenRefreshTimer: NodeJS.Timeout | null = null;
  private onTokenRefreshCallback: ((token: string) => void) | null = null;

  /**
   * Sign in with Firebase and link Spotify account
   */
  async signInWithEmailAndPassword(
    email: string,
    password: string
  ): Promise<UserAuth> {
    // Step 1: Firebase Authentication
    const firebaseCredential = await auth().signInWithEmailAndPassword(
      email,
      password
    );

    if (!firebaseCredential.user) {
      throw new Error('Firebase authentication failed');
    }

    // Step 2: Spotify OAuth
    const spotifyAuth = await this.authorizeSpotify();
    
    // Step 3: Store Spotify tokens securely
    await this.storeSpotifyTokens({
      accessToken: spotifyAuth.accessToken,
      refreshToken: spotifyAuth.refreshToken,
      expiresAt: spotifyAuth.accessTokenExpirationDate
        ? new Date(spotifyAuth.accessTokenExpirationDate).getTime()
        : Date.now() + 3600 * 1000,
    });

    // Step 4: Set up automatic token refresh
    this.scheduleTokenRefresh();

    return {
      firebaseUid: firebaseCredential.user.uid,
      spotifyUserId: spotifyAuth.tokenAdditionalParameters?.user_id || '',
      email: firebaseCredential.user.email || email,
    };
  }

  /**
   * Register new user with Firebase
   */
  async registerWithEmailAndPassword(
    email: string,
    password: string
  ): Promise<UserAuth> {
    const firebaseCredential = await auth().createUserWithEmailAndPassword(
      email,
      password
    );

    if (!firebaseCredential.user) {
      throw new Error('Firebase registration failed');
    }

    // Follow same Spotify OAuth flow
    const spotifyAuth = await this.authorizeSpotify();
    
    await this.storeSpotifyTokens({
      accessToken: spotifyAuth.accessToken,
      refreshToken: spotifyAuth.refreshToken,
      expiresAt: spotifyAuth.accessTokenExpirationDate
        ? new Date(spotifyAuth.accessTokenExpirationDate).getTime()
        : Date.now() + 3600 * 1000,
    });

    this.scheduleTokenRefresh();

    return {
      firebaseUid: firebaseCredential.user.uid,
      spotifyUserId: spotifyAuth.tokenAdditionalParameters?.user_id || '',
      email: firebaseCredential.user.email || email,
    };
  }

  /**
   * Authorize with Spotify using OAuth 2.0 PKCE flow
   */
  private async authorizeSpotify(): Promise<AuthorizeResult> {
    try {
      const result = await authorize(SPOTIFY_CONFIG);
      return result;
    } catch (error) {
      throw new Error(`Spotify authorization failed: ${error}`);
    }
  }

  /**
   * Get valid Spotify access token (refreshes if expired)
   */
  async getSpotifyAccessToken(): Promise<string> {
    const tokens = await this.getSpotifyTokens();
    
    if (!tokens) {
      throw new Error('No Spotify tokens found. Please re-authenticate.');
    }

    // Check if token expires in next 5 minutes (buffer for network latency)
    const isExpiringSoon = tokens.expiresAt < Date.now() + 5 * 60 * 1000;

    if (isExpiringSoon) {
      console.log('[AuthRepository] Token expiring soon, refreshing...');
      const newTokens = await this.refreshSpotifyToken();
      return newTokens.accessToken;
    }

    return tokens.accessToken;
  }

  /**
   * Refresh Spotify access token using refresh token
   */
  private async refreshSpotifyToken(): Promise<AuthTokens> {
    const tokens = await this.getSpotifyTokens();
    
    if (!tokens?.refreshToken) {
      throw new Error('No refresh token available');
    }

    try {
      const refreshedState = await refresh(SPOTIFY_CONFIG, {
        refreshToken: tokens.refreshToken,
      });

      const newTokens: AuthTokens = {
        accessToken: refreshedState.accessToken,
        refreshToken: refreshedState.refreshToken || tokens.refreshToken,
        expiresAt: refreshedState.accessTokenExpirationDate
          ? new Date(refreshedState.accessTokenExpirationDate).getTime()
          : Date.now() + 3600 * 1000,
      };

      await this.storeSpotifyTokens(newTokens);
      
      // Notify callback (useful for data sources)
      if (this.onTokenRefreshCallback) {
        this.onTokenRefreshCallback(newTokens.accessToken);
      }

      return newTokens;
    } catch (error) {
      console.error('[AuthRepository] Token refresh failed:', error);
      throw new Error('Failed to refresh Spotify token. Please re-authenticate.');
    }
  }

  /**
   * Schedule automatic token refresh 5 minutes before expiry
   */
  private async scheduleTokenRefresh(): Promise<void> {
    // Clear existing timer
    if (this.tokenRefreshTimer) {
      clearTimeout(this.tokenRefreshTimer);
    }

    const tokens = await this.getSpotifyTokens();
    
    if (!tokens) return;

    // Calculate time until refresh (5 minutes before expiry)
    const timeUntilRefresh = tokens.expiresAt - Date.now() - 5 * 60 * 1000;

    if (timeUntilRefresh > 0) {
      console.log(
        `[AuthRepository] Token refresh scheduled in ${Math.round(timeUntilRefresh / 1000)}s`
      );
      
      this.tokenRefreshTimer = setTimeout(async () => {
        try {
          await this.refreshSpotifyToken();
          // Reschedule for next cycle
          this.scheduleTokenRefresh();
        } catch (error) {
          console.error('[AuthRepository] Auto-refresh failed:', error);
        }
      }, timeUntilRefresh);
    } else {
      // Token already expired or expires very soon
      this.refreshSpotifyToken().then(() => this.scheduleTokenRefresh());
    }
  }

  /**
   * Store Spotify tokens securely in Keychain
   */
  private async storeSpotifyTokens(tokens: AuthTokens): Promise<void> {
    await Keychain.setGenericPassword(
      'spotify_tokens',
      JSON.stringify(tokens),
      { service: 'jamtraffic.spotify' }
    );
  }

  /**
   * Retrieve Spotify tokens from Keychain
   */
  private async getSpotifyTokens(): Promise<AuthTokens | null> {
    try {
      const credentials = await Keychain.getGenericPassword({
        service: 'jamtraffic.spotify',
      });

      if (credentials) {
        return JSON.parse(credentials.password) as AuthTokens;
      }
      return null;
    } catch (error) {
      console.error('[AuthRepository] Failed to retrieve tokens:', error);
      return null;
    }
  }

  /**
   * Sign out - clear all auth state
   */
  async signOut(): Promise<void> {
    if (this.tokenRefreshTimer) {
      clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }

    await auth().signOut();
    await Keychain.resetGenericPassword({ service: 'jamtraffic.spotify' });
  }

  /**
   * Register callback for token refresh events
   */
  onTokenRefresh(callback: (token: string) => void): void {
    this.onTokenRefreshCallback = callback;
  }

  /**
   * Get current Firebase user
   */
  getCurrentUser(): UserAuth | null {
    const firebaseUser = auth().currentUser;
    
    if (!firebaseUser) return null;

    return {
      firebaseUid: firebaseUser.uid,
      spotifyUserId: '', // Need to fetch from stored data or custom claims
      email: firebaseUser.email || '',
    };
  }
}
