# JamTraffic - Installation & Setup Guide

## Prerequisites

- Node.js >= 18
- React Native CLI
- Xcode 14+ (iOS)
- Android Studio (Android)
- CocoaPods (iOS)

---

## 1. Clone & Install Dependencies

```bash
git clone <repository-url>
cd bumper
npm install

# iOS only
cd ios && pod install && cd ..
```

---

## 2. Firebase Configuration

### Create Firebase Project
1. Go to [Firebase Console](https://console.firebase.google.com/)
2. Create new project
3. Add iOS and Android apps

### Download Config Files
- **iOS**: Download `GoogleService-Info.plist` → place in `ios/jamtraffic/`
- **Android**: Download `google-services.json` → place in `android/app/`

### Enable Services
- Authentication → Email/Password
- Realtime Database → Create database
- Cloud Functions (optional)

### Security Rules
```bash
# Deploy security rules
firebase deploy --only database
```

---

## 3. Spotify Developer Setup

1. Go to [Spotify Developer Dashboard](https://developer.spotify.com/dashboard/)
2. Create new app
3. Add redirect URI: `jamtraffic://spotify-callback`
4. Note your **Client ID**

### Configure App Auth
Create `.env` file:
```env
SPOTIFY_CLIENT_ID=your_client_id_here
```

---

## 4. Google Maps SDK

### iOS
1. Get API key from [Google Cloud Console](https://console.cloud.google.com/)
2. Enable Maps SDK for iOS
3. Add to `ios/jamtraffic/AppDelegate.mm`:
```objc
#import <GoogleMaps/GoogleMaps.h>

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions
{
  [GMSServices provideAPIKey:@"YOUR_API_KEY"];
  // ... rest of code
}
```

### Android
Add to `android/app/src/main/AndroidManifest.xml`:
```xml
<application>
  <meta-data
    android:name="com.google.android.geo.API_KEY"
    android:value="YOUR_API_KEY"/>
</application>
```

---

## 5. Background Geolocation Setup

### iOS Permissions
Add to `ios/jamtraffic/Info.plist`:
```xml
<key>NSLocationAlwaysAndWhenInUseUsageDescription</key>
<string>JamTraffic needs your location to discover nearby music</string>
<key>NSLocationWhenInUseUsageDescription</key>
<string>JamTraffic needs your location to discover nearby music</string>
<key>UIBackgroundModes</key>
<array>
  <string>location</string>
  <string>audio</string>
</array>
```

### Android Permissions
Already configured in library, but ensure:
```xml
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />
```

---

## 6. Run the App

### iOS
```bash
npm run ios
```

### Android
```bash
npm run android
```

---

## 7. Testing Authentication

1. Register with email/password
2. App redirects to Spotify OAuth
3. Approve permissions
4. Redirects back to app
5. Location tracking starts automatically

---

## Troubleshooting

### "Module not found" errors
```bash
npm install
cd ios && pod install && cd ..
```

### Firebase not initializing
- Verify config files are in correct directories
- Check bundle ID matches Firebase console

### Spotify OAuth not working
- Verify redirect URI in Spotify dashboard
- Check URL scheme in Xcode/Android manifest

### Location not updating
- Grant "Always" location permission
- Check Firebase rules allow writes

---

## Project Structure Verification

Ensure these files exist:
```
bumper/
├── src/
│   ├── data/
│   │   ├── datasources/
│   │   │   ├── location/LocationDataSource.ts
│   │   │   └── music/SpotifyDataSource.ts
│   │   └── repositories/
│   │       └── AuthRepository.ts
│   ├── domain/
│   │   └── services/
│   │       ├── LocationManager.ts
│   │       ├── MusicSyncService.ts
│   │       └── AuthService.ts
│   └── docs/
│       ├── architecture.md
│       └── firebase-database-schema.md
├── package.json
├── tsconfig.json
└── .env
```

---

## Next Steps

1. Implement UI screens (MapScreen, AuthScreen, PlayerScreen)
2. Set up state management with Zustand
3. Integrate react-native-maps with custom markers
4. Deploy Firebase Cloud Functions for cleanup
5. Test sync accuracy with multiple devices

---

**Need help?** Check the [architecture.md](docs/architecture.md) for detailed system design.
