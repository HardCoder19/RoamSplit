import React, { useEffect, useState } from 'react';
import { Image, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { COLORS } from '../theme/colors';

interface MemberAvatarProps {
  name: string;
  avatarUrl?: string | null;
  color?: string;
  size?: number;
  borderWidth?: number;
  borderColor?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Circular member avatar that renders the user's profile picture when set,
 * falling back cleanly to a warm monogram initial circle if missing or unavailable.
 */
export const MemberAvatar: React.FC<MemberAvatarProps> = ({
  name,
  avatarUrl,
  color = COLORS.ink,
  size = 32,
  borderWidth = 0,
  borderColor = COLORS.bg,
  style,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const showPhoto = Boolean(avatarUrl && avatarUrl.trim().length > 0 && !imgFailed);
  const initial = (name.trim() || 'U').slice(0, 1).toUpperCase();
  const fontSize = Math.max(10, Math.round(size * 0.39));

  return (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          borderWidth,
          borderColor,
        },
        style,
      ]}
    >
      {showPhoto ? (
        <Image
          source={{ uri: avatarUrl! }}
          style={styles.photo}
          resizeMode="cover"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <Text style={[styles.initial, { fontSize }]}>{initial}</Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  initial: {
    fontWeight: '600',
    color: '#FFFFFF',
  },
});
