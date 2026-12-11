import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { COLORS } from '../theme/colors';

interface Props {
  size?: number;
}

export const BrandLogo: React.FC<Props> = ({ size = 36 }) => {
  const radius = Math.round(size * 0.24);
  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: radius,
        },
      ]}
    >
      <Image
        source={require('../../assets/icon.png')}
        style={{ width: size, height: size }}
        resizeMode="cover"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    overflow: 'hidden',
    backgroundColor: COLORS.ink,
  },
});
