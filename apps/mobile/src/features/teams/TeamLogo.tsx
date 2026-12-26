import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { teamInitials } from '@baseball/shared';
import NetInfo from '@react-native-community/netinfo';
import { SvgUri } from 'react-native-svg';
import { AppModal } from '../../navigation/AppModal';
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
 *
 * With `name`, a team with no logo to show gets its default one instead: its
 * initials on plain gray, the same in every theme and not tappable.
 *
 * With `enlargeLabel` (the team's name) the chip is a button that opens the
 * logo large in a pop-out, closed by tapping anywhere, its Close button or
 * Android's back. Leave it off where a tap already does something else (the
 * team switcher's chips).
 */
export function TeamLogo({
  uri,
  size,
  testID,
  name,
  enlargeLabel,
}: {
  uri: string | null | undefined;
  size: number;
  testID?: string;
  name?: string;
  enlargeLabel?: string;
}) {
  const [enlarged, setEnlarged] = useState(false);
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

  // Stable for a URL: `SvgUri` fetches again whenever its onError changes, so a
  // new callback on every render (opening the pop-out re-renders) would re-fetch
  // a logo already on screen, and a failed re-fetch would hide it.
  const onError = useCallback(
    (error?: unknown) => {
      console.warn('[team-logo] could not load the team logo', uri, error);
      setFailedUri(uri ?? null);
    },
    [uri],
  );

  // The pop-out belongs to the logo on screen: when that goes (failed, or
  // another team's logo), close it, so a retry or a switch never reopens it
  // without a tap.
  useEffect(() => {
    setEnlarged(false);
  }, [uri, failed]);

  const scopeStyle = useMemo(() => fixedSize(size), [size]);

  if (!isDisplayableLogoUrl(uri) || failed) {
    if (!name) return null;
    return (
      <ThemeScope theme="light" statusBar={false} style={scopeStyle}>
        <InitialsChip name={name} size={size} />
      </ThemeScope>
    );
  }
  const chip = (
    <ThemeScope theme="light" statusBar={false} style={scopeStyle}>
      <LogoChip testID={testID} uri={uri} size={size} attempt={attempt} onError={onError} />
    </ThemeScope>
  );
  if (!enlargeLabel) return chip;
  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={`${enlargeLabel} logo`}
        accessibilityHint="Shows the logo larger"
        hitSlop={8}
        onPress={() => setEnlarged(true)}
        style={scopeStyle}
      >
        {chip}
      </Pressable>
      <EnlargedLogo
        visible={enlarged}
        uri={uri}
        label={enlargeLabel}
        attempt={attempt}
        onClose={() => setEnlarged(false)}
      />
    </>
  );
}

/**
 * The wrapper's style: exactly the chip's size, neither growing nor shrinking.
 * `ThemeScope` starts from `flex: 1`; `flex: 0` replaces it. (Overriding only
 * flexGrow, flexShrink and an `auto` flexBasis isn't enough: with `flex` still
 * positive, Yoga resolves an auto basis to 0, so the wrapper took no width and
 * the chip was drawn over the team name beside it.)
 */
export function fixedSize(size: number): ViewStyle {
  return { flex: 0, flexShrink: 0, width: size, height: size };
}

/** The default logo. Hidden from screen readers: the team's name is always beside it. */
function InitialsChip({ name, size }: { name: string; size: number }) {
  return (
    <View
      testID="team-initials"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="bg-gray-600 items-center justify-center"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.2) }}
    >
      <Text allowFontScaling={false} className="font-bold text-white" style={{ fontSize: Math.round(size * 0.4) }}>
        {teamInitials(name)}
      </Text>
    </View>
  );
}

interface LogoImageProps {
  uri: string;
  attempt: number;
  onError: (error?: unknown) => void;
}

/** The logo on its white chip, padded so it never touches the rounded corners. */
function LogoChip({ testID, uri, size, attempt, onError }: LogoImageProps & { testID?: string; size: number }) {
  const padding = Math.max(1, Math.round(size * 0.08));
  return (
    <View
      testID={testID}
      className="bg-white overflow-hidden"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.2), padding }}
    >
      <LogoImage uri={uri} attempt={attempt} onError={onError} inner={size - padding * 2} />
    </View>
  );
}

function LogoImage({ uri, attempt, onError, inner }: LogoImageProps & { inner: number }) {
  if (isSvgLogoUrl(uri)) {
    return <SvgUri key={`${uri}#${attempt}`} uri={uri} width={inner} height={inner} onError={onError} />;
  }
  return (
    <Image
      key={`${uri}#${attempt}`}
      source={{ uri }}
      resizeMode="contain"
      style={{ width: '100%', height: '100%' }}
      accessibilityIgnoresInvertColors
      accessible={false}
      onError={(event) => onError(event.nativeEvent?.error)}
    />
  );
}

/** The largest the pop-out draws a logo, in points. */
const ENLARGED_MAX_SIZE = 360;

/**
 * The logo large over a dimmed screen. The whole pop-out is a Light island, so
 * the backdrop stays black and the text white in Dark and Dugout too. Its load
 * failing is its own: the small logo stays, and the pop-out says so and can
 * still be closed. Each opening tries again.
 */
function EnlargedLogo({
  visible,
  uri,
  label,
  attempt,
  onClose,
}: Omit<LogoImageProps, 'onError'> & { visible: boolean; label: string; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const size = Math.max(120, Math.min(ENLARGED_MAX_SIZE, Math.min(width, height) - 96));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (visible) setFailed(false);
  }, [visible, uri]);
  const onError = useCallback(
    (error?: unknown) => {
      console.warn('[team-logo] could not load the enlarged team logo', uri, error);
      setFailed(true);
    },
    [uri],
  );
  return (
    <AppModal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <ThemeScope theme="light" statusBar={false}>
        <View accessibilityViewIsModal className="flex-1 items-center justify-center bg-black/80 px-8">
          {/* Tapping the dimmed screen closes it. Kept out of the accessibility
              tree, so screen readers reach the logo, name, message and Close
              button one by one instead of one full-screen element. */}
          <Pressable
            testID="team-logo-enlarged"
            accessible={false}
            importantForAccessibility="no"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
          {failed ? (
            <Text className="text-base text-white text-center">Couldn't load the logo.</Text>
          ) : (
            <View
              accessible
              accessibilityRole="image"
              accessibilityLabel={`${label} logo`}
              style={fixedSize(size)}
            >
              <LogoChip uri={uri} size={size} attempt={attempt} onError={onError} />
            </View>
          )}
          <Text className="mt-5 text-lg font-bold text-white text-center" numberOfLines={2}>
            {label}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            hitSlop={8}
            className="mt-6 rounded-full border border-white/70 px-6 py-2"
          >
            <Text className="text-base font-semibold text-white">Close</Text>
          </Pressable>
        </View>
      </ThemeScope>
    </AppModal>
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
