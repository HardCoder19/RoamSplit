import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MemberAvatar } from './MemberAvatar';
import { COLORS } from '../theme/colors';
import { Friend } from '../types';

interface MemberSelectAvatarProps {
  member: Friend;
  selected: boolean;
  onPress: () => void;
  size?: number;
}

/**
 * Circular profile-photo toggle used to assign crew members to itemized expense lines.
 * Displays the member's real profile picture (or clean monochrome monogram fallback)
 * with a crisp accent selection ring + checkmark badge when selected, and dimmed when unselected.
 */
export const MemberSelectAvatar: React.FC<MemberSelectAvatarProps> = ({
  member,
  selected,
  onPress,
  size = 30,
}) => {
  const ringSize = size + 6;
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={member.name}
      style={[
        styles.ring,
        {
          width: ringSize,
          height: ringSize,
          borderRadius: ringSize / 2,
          borderColor: selected ? COLORS.accent : COLORS.border,
          backgroundColor: selected ? COLORS.surface : 'transparent',
        },
      ]}
    >
      <View style={!selected && styles.dimmed}>
        <MemberAvatar
          name={member.name}
          avatarUrl={member.avatarUrl}
          color={selected ? COLORS.ink : COLORS.inkMuted}
          size={size}
        />
      </View>
      {selected ? (
        <View style={styles.checkBadge}>
          <Ionicons name="checkmark" size={9} color={COLORS.onPrimary} />
        </View>
      ) : null}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  ring: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    position: 'relative',
  },
  dimmed: {
    opacity: 0.35,
  },
  checkBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: COLORS.accent,
    borderWidth: 1.5,
    borderColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
