import { useEffect, useMemo, useState } from 'react';
import { Image, View, type ViewStyle } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { SvgUri } from 'react-native-svg';
import { ThemeScope } from '../../theme/ThemeScope';

/**
 * A team's uploaded logo (Custom branding, `teams.logo_url`), shown whole on a
 * white chip in every theme, as the web's `.logo-chip`: logos are made for
 * white, so a dark logo on a transparent background stays visible in Dark and
 * Dugout and on the brand-colored league hero. The chip is a Light island so
 * its `bg-white` stays white; the island is held to the chip's size, since a
 * `ThemeScope` fills its parent by default and would crowd the team name.
 *
 * SVG logos (the web branding form accepts them) go through `react-native-svg`,
 * since React Native's `Image` can't draw a remote SVG. Renders nothing without
 * a usable http(s) URL or while the image has failed to load, so a broken logo
 * never leaves an empty box; a failed logo is tried again when the device
 * comes back online (an offline cold start publishes the cached URL before the
 * image is on the device).
 */
export function TeamLogo({ uri, size, testID }: { uri: string | null | undefined; size: number; testID?: string }) {
  // The URL whose load failed. Keyed by URL, so a late error from a previous
  // logo's request (the team switched while it loaded) can't hide this one.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const failed = failedUri !== null && failedUri === uri;
  // Bumped to remount the image, so a retry makes a fresh request.
  const [attempt, setAttempt] = useState(0);

  // While failed, wait for the device to go from offline to online, then try
  // again. Only that transition retries: NetInfo reports the current state on
  // subscribing, so retrying on any "online" would loop on a logo that is gone.
  useEffect(() => {
    if (!failed) return undefined;
    let sawOffline = false;
    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable);
      if (!online) {
        sawOffline = true;
        return;
      }
      if (!sawOffline) return;
      setFailedUri(null);
      setAttempt((count) => count + 1);
    });
    return unsubscribe;
  }, [failed]);

  const scopeStyle = useMemo<ViewStyle>(
    () => ({ flexGrow: 0, flexShrink: 0, flexBasis: 'auto', width: size, height: size }),
    [size],
  );

  if (!isDisplayableLogoUrl(uri) || failed) return null;
  const padding = Math.max(1, Math.round(size * 0.08));
  const inner = size - padding * 2;
  const requestedUri = uri;
  const onError = (error?: unknown) => {
    console.warn('[team-logo] could not load the team logo', requestedUri, error);
    setFailedUri(requestedUri);
  };
  return (
    <ThemeScope theme="light" statusBar={false} style={scopeStyle}>
      <View
        testID={testID}
        className="bg-white overflow-hidden"
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.2), padding }}
      >
        {isSvgLogoUrl(uri) ? (
          <SvgUri key={`${uri}#${attempt}`} uri={uri} width={inner} height={inner} onError={onError} />
        ) : (
          <Image
            key={`${uri}#${attempt}`}
            source={{ uri }}
            resizeMode="contain"
            style={{ width: '100%', height: '100%' }}
            accessibilityIgnoresInvertColors
            accessible={false}
            onError={(event) => onError(event.nativeEvent?.error)}
          />
        )}
      </View>
    </ThemeScope>
  );
}

/** Only http(s) URLs are shown; anything else in `logo_url` is ignored. */
export function isDisplayableLogoUrl(uri: string | null | undefined): uri is string {
  return typeof uri === 'string' && /^https?:\/\/\S+$/i.test(uri);
}

/** An SVG upload: the branding upload keeps the file's extension (`<team>/logo.svg?v=…`). */
export function isSvgLogoUrl(uri: string): boolean {
  return /\.svg$/i.test(uri.split(/[?#]/)[0]);
}
