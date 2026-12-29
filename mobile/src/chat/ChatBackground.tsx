import { Image, StyleSheet, View } from 'react-native';
import type { Preset, Wallpaper } from '../core/wallpaper';

const TILES: Record<Preset, number> = {
  classic: require('../../assets/wallpaper/classic.png'),
  sky: require('../../assets/wallpaper/sky.png'),
  sage: require('../../assets/wallpaper/sage.png'),
  blush: require('../../assets/wallpaper/blush.png'),
  sand: require('../../assets/wallpaper/sand.png'),
};

/** Behind the messages. */
export function ChatBackground({ wallpaper, origin }: { wallpaper: Wallpaper; origin: string }) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {'image' in wallpaper ? (
        <Image source={{ uri: `${origin}${wallpaper.image}` }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      ) : (
        <Image source={TILES[wallpaper.preset]} style={styles.tiles} resizeMode="repeat" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ tiles: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' } });
