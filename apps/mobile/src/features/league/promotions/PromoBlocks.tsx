import { Image, Linking, Text, TouchableOpacity, View } from 'react-native';
import { SectionHeader } from '@baseball/ui';
import type { LeagueHomeAnnouncement, LeagueHomePromotionBlock, LeagueHomeSponsorAd } from '@baseball/shared';
import { ThemeScope } from '../../../theme/ThemeScope';
import { PromoCarousel } from './PromoCarousel';

/**
 * The league's announcements and sponsor ads on the league home (from the
 * optional `announcements` / `sponsorAds` of the response). Photos sit on white
 * in every theme (a Light island), since sponsor logos are made for white;
 * they're shown whole, never cropped.
 */

function openLink(url: string): void {
  Linking.openURL(url).catch((error: unknown) => console.warn('[league-promotions] could not open link', url, error));
}

/** A photo shown whole on a white 3:2 frame. */
function PhotoFrame({ uri, label }: { uri: string; label?: string }) {
  return (
    <ThemeScope theme="light" statusBar={false}>
      <View className="bg-white rounded-lg border border-gray-200 overflow-hidden" style={{ aspectRatio: 1.5 }}>
        <Image
          source={{ uri }}
          resizeMode="contain"
          style={{ width: '100%', height: '100%' }}
          accessibilityIgnoresInvertColors
          accessible={Boolean(label)}
          accessibilityLabel={label}
        />
      </View>
    </ThemeScope>
  );
}

export function AnnouncementsBlock({ block }: { block?: LeagueHomePromotionBlock<LeagueHomeAnnouncement> }) {
  if (!block || block.items.length === 0) return null;
  const card = (item: LeagueHomeAnnouncement) => (
    <View key={item.id} className="rounded-xl border border-gray-200 bg-white p-4 mb-2">
      {item.imageUrl ? (
        <View className="mb-3">
          <PhotoFrame uri={item.imageUrl} />
        </View>
      ) : null}
      <Text className="text-lg font-bold text-gray-900">{item.title}</Text>
      {item.body ? <Text className="text-sm text-gray-800 mt-1">{item.body}</Text> : null}
      {item.linkUrl ? (
        <TouchableOpacity accessibilityRole="link" onPress={() => openLink(item.linkUrl!)} className="mt-2">
          <Text className="text-sm font-semibold text-brand-700">Learn more →</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
  return (
    <View testID="league-announcements" className="px-4 mt-4">
      <SectionHeader title="Announcements" />
      {block.display === 'slideshow' ? (
        <PromoCarousel label="Announcements" count={block.items.length} renderItem={(i) => card(block.items[i])} />
      ) : (
        block.items.map(card)
      )}
    </View>
  );
}

export function SponsorsBlock({ block }: { block?: LeagueHomePromotionBlock<LeagueHomeSponsorAd> }) {
  if (!block || block.items.length === 0) return null;
  const tile = (item: LeagueHomeSponsorAd) => {
    const body = (
      <>
        <PhotoFrame uri={item.imageUrl} label={item.sponsorName} />
        <Text className="text-sm font-semibold text-gray-900 text-center mt-1">{item.sponsorName}</Text>
      </>
    );
    return item.linkUrl ? (
      <TouchableOpacity
        accessibilityRole="link"
        accessibilityLabel={item.sponsorName}
        onPress={() => openLink(item.linkUrl!)}
      >
        {body}
      </TouchableOpacity>
    ) : (
      <View>{body}</View>
    );
  };
  return (
    <View testID="league-sponsors" className="px-4 mt-4">
      <SectionHeader title="Our sponsors" />
      {block.display === 'slideshow' ? (
        <PromoCarousel label="Sponsors" count={block.items.length} renderItem={(i) => tile(block.items[i])} />
      ) : (
        <View className="flex-row flex-wrap" style={{ marginHorizontal: -4 }}>
          {block.items.map((item) => (
            <View key={item.id} className="w-1/2 p-1">
              {tile(item)}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
