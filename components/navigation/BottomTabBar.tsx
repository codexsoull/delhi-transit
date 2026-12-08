import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Tabs } from 'expo-router';
import Animated, {
  Easing,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/ui/AppText';
import { useTheme } from '@/hooks/useTheme';
import type { PrimaryTabName } from '@/types/navigation';

type IoniconName = ComponentProps<typeof Ionicons>['name'];
type BottomTabBarProps = Parameters<
  NonNullable<ComponentProps<typeof Tabs>['tabBar']>
>[0];

const TAB_ICONS: Record<
  PrimaryTabName,
  { active: IoniconName; inactive: IoniconName }
> = {
  index: { active: 'home', inactive: 'home-outline' },
  plan: { active: 'navigate', inactive: 'navigate-outline' },
  map: { active: 'map', inactive: 'map-outline' },
  assistant: { active: 'sparkles', inactive: 'sparkles-outline' },
  saved: { active: 'bookmark', inactive: 'bookmark-outline' },
  profile: { active: 'person', inactive: 'person-outline' },
};

const TIMING_CONFIG = {
  duration: 180,
  easing: Easing.out(Easing.cubic),
};

interface TabItemProps {
  routeName: string;
  label: string;
  accessibilityLabel?: string;
  isFocused: boolean;
  onPress: () => void;
  onLongPress: () => void;
}

function isPrimaryTabName(name: string): name is PrimaryTabName {
  return name in TAB_ICONS;
}

function TabItem({
  routeName,
  label,
  accessibilityLabel,
  isFocused,
  onPress,
  onLongPress,
}: TabItemProps) {
  const { theme } = useTheme();
  const iconSet = isPrimaryTabName(routeName)
    ? TAB_ICONS[routeName]
    : TAB_ICONS.index;

  const pillAnimatedStyle = useAnimatedStyle(() => ({
    opacity: withTiming(isFocused ? 1 : 0, TIMING_CONFIG),
    transform: [
      { scaleX: withTiming(isFocused ? 1 : 0.72, TIMING_CONFIG) },
    ],
  }));

  const iconAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: withTiming(isFocused ? -1 : 0, TIMING_CONFIG) },
    ],
  }));

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={isFocused ? { selected: true } : {}}
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.tabButton}
    >
      <View style={styles.iconWrapper}>
        <Animated.View
          style={[
            styles.activePill,
            {
              backgroundColor: theme.colors.tabIndicator,
              borderRadius: theme.radii.pill,
            },
            pillAnimatedStyle,
          ]}
        />
        <Animated.View style={iconAnimatedStyle}>
          <Ionicons
            name={isFocused ? iconSet.active : iconSet.inactive}
            size={22}
            color={
              isFocused ? theme.colors.tabActive : theme.colors.tabInactive
            }
          />
        </Animated.View>
      </View>
      <AppText
        variant="label"
        numberOfLines={1}
        style={{
          color: isFocused ? theme.colors.tabActive : theme.colors.tabInactive,
          fontWeight: isFocused ? '600' : '500',
          marginTop: 2,
        }}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Reusable bottom tab navigation bar for primary commuter sections.
 */
export function BottomTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: BottomTabBarProps) {
  const { theme } = useTheme();
  const bottomInset = Math.max(insets.bottom, theme.spacing.sm);

  return (
    <View
      style={[
        styles.wrapper,
        {
          backgroundColor: theme.colors.tabBarBackground,
          borderTopColor: theme.colors.tabBarBorder,
          paddingBottom: bottomInset,
          paddingTop: theme.spacing.sm,
        },
      ]}
    >
      <View
        style={[
          styles.inner,
          { maxWidth: theme.layout.maxContentWidth },
        ]}
      >
        {state.routes.map((route, index) => {
          const descriptor = descriptors[route.key];
          const options = descriptor?.options;
          const label =
            typeof options?.tabBarLabel === 'string'
              ? options.tabBarLabel
              : typeof options?.title === 'string'
                ? options.title
                : route.name;

          const isFocused = state.index === index;

          const handlePress = () => {
            const event = emitter.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });

            if (!isFocused && !event.defaultPrevented) {
              navigateToTab(route.key);
            }
          };

          const handleLongPress = () => {
            emitter.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          return (
            <TabItem
              key={route.key}
              routeName={route.name}
              label={label}
              accessibilityLabel={options?.tabBarAccessibilityLabel}
              isFocused={isFocused}
              onPress={handlePress}
              onLongPress={handleLongPress}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 4,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  iconWrapper: {
    width: 40,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activePill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
});
