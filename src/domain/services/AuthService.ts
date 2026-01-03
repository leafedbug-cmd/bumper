/**
 * AuthService.ts
 * Domain Layer - High-level authentication orchestration
 */

import { AuthRepository } from '../../data/repositories/AuthRepository';
import { SpotifyDataSource } from '../../data/datasources/music/SpotifyDataSource';

export interface AuthCredentials {
  email: string;
  password: string;
}

export interface AuthUser {
  uid: string;
  email: string;
  spotifyUserId: string;
  displayName?: string;
}

export class AuthService {
  private authRepository: AuthRepository;
  private spotifyDataSource: SpotifyDataSource;

  constructor() {
    this.authRepository = new AuthRepository();
    
    // Initialize Spotify data source with token provider
    this.spotifyDataSource = new SpotifyDataSource(
      () => this.authRepository.getSpotifyAccessToken()
    );

    // Set up token refresh listener
    this.authRepository.onTokenRefresh((newToken) => {
      console.log('[AuthService] Token refreshed automatically');
    });
  }

  /**
   * Sign in with email/password + Spotify OAuth
   */
  async signIn(credentials: AuthCredentials): Promise<AuthUser> {
    const authResult = await this.authRepository.signInWithEmailAndPassword(
      credentials.email,
      credentials.password
    );

    // Fetch Spotify profile to get display name
    const spotifyProfile = await this.spotifyDataSource.getUserProfile();

    return {
      uid: authResult.firebaseUid,
      email: authResult.email,
      spotifyUserId: spotifyProfile.id,
      displayName: spotifyProfile.display_name,
    };
  }

  /**
   * Register new user
   */
  async register(credentials: AuthCredentials): Promise<AuthUser> {
    const authResult = await this.authRepository.registerWithEmailAndPassword(
      credentials.email,
      credentials.password
    );

    const spotifyProfile = await this.spotifyDataSource.getUserProfile();

    return {
      uid: authResult.firebaseUid,
      email: authResult.email,
      spotifyUserId: spotifyProfile.id,
      displayName: spotifyProfile.display_name,
    };
  }

  /**
   * Sign out - clear all sessions
   */
  async signOut(): Promise<void> {
    await this.authRepository.signOut();
  }

  /**
   * Get current authenticated user
   */
  getCurrentUser(): AuthUser | null {
    const currentUser = this.authRepository.getCurrentUser();
    
    if (!currentUser) return null;

    return {
      uid: currentUser.firebaseUid,
      email: currentUser.email,
      spotifyUserId: currentUser.spotifyUserId,
    };
  }

  /**
   * Check if user is authenticated
   */
  isAuthenticated(): boolean {
    return this.getCurrentUser() !== null;
  }

  /**
   * Force token refresh (useful for testing)
   */
  async refreshToken(): Promise<string> {
    return await this.authRepository.getSpotifyAccessToken();
  }
}
