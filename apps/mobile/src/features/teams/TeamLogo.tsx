import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { ThemeScope } from '../../theme/ThemeScope';

/**
 * A team's uploaded logo (Custom branding, `teams.logo_url`), shown whole on a
 * white chip in every theme, as the web's `.logo-chip`: logos are made for
 * white, so a dark logo on a transparent background stays visible in Dark and
 * Dugout and on the brand-colored league hero. The chip is a Light island so
 * its `bg-white` stays white. Renders nothing without a usable http(s) URL or
 * once the image fails to load, so a broken logo never leaves an empty box.
 */
export function TeamLogo({ uri, size, testID }: { uri: string | null | undefined; size: number; testID?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);

  if (!isDisplayableLogoUrl(uri) || failed) return null;
  const padding = Math.max(1, Math.round(size * 0.08));
  return (
    <ThemeScope theme="light" statusBar={false}>
      <View
        testID={testID}
        className="bg-white overflow-hidden"
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.2), padding }}
      >
        <Image
          source={{ uri }}
          resizeMode="contain"
          style={{ width: '100%', height: '100%' }}
          accessibilityIgnoresInvertColors
          accessible={false}
          onError={() => {
            console.warn('[team-logo] could not load the team logo', uri);
            setFailed(true);
          }}
        />
      </View>
    </ThemeScope>
  );
}

/** Only http(s) URLs are shown; anything else in `logo_url` is ignored. */
export function isDisplayableLogoUrl(uri: string | null | undefined): uri is string {
  return typeof uri === 'string' && /^https?:\/\/\S+$/i.test(uri);
}
