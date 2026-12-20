import { useEffect, useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, type Tabs } from 'expo-router';
import Animated, {
  Easing,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/ui/AppText';
import { GlassSurface } from '@/components/ui/GlassSurface';
import { useTheme } from '@/hooks/useTheme';
import {
  clearActiveTrip,
  subscribeToActiveTrip,
  type ActiveTripSummary,
} from '@/services/journey/activeTripStore';
import type { PrimaryTabName } from '@/types/navigation';
import { selectionTick } from '@/utils/haptics';

type IoniconName = ComponentProps<typeof Ionicons>['name'];
type BottomTabBarProps = Parameters<
  NonNullable<ComponentProps<typeof Tabs>['tabBar']>
>[0];

const TAB_ICONS: Record<
  PrimaryTabName,
  { active: IoniconName; inactive: IoniconName }
> = {
  index: { active: 'train', inactive: 'train-outline' },
  map: { active: 'map', inactive: 'map-outline' },
  assistant: {
    active: 'chatbubble-ellipses',
    inactive: 'chatbubble-ellipses-outline',
  },
  saved: { active: 'bookmark', inactive: 'bookmark-outline' },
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
      { scaleX: withTiming(isFocused ? 1 : 0.78, TIMING_CONFIG) },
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
            size={21}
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
          fontSize: 12,
        }}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Floating Glass Pill Bottom Navigation Bar with optional floating Active Trip pill.
 */
export function BottomTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: BottomTabBarProps) {
  const { theme } = useTheme();
  const [activeTrip, setActiveTrip] = useState<ActiveTripSummary | null>(null);
  const bottomInset = Math.max(insets.bottom, 10);

  useEffect(() => subscribeToActiveTrip(setActiveTrip), []);

  const handleOpenActiveTrip = () => {
    if (!activeTrip) return;
    selectionTick();
    router.push({
      pathname: '/live-journey',
      params: {
        originStationId: activeTrip.originStationId,
        destinationStationId: activeTrip.destinationStationId,
        preference: activeTrip.preference,
        ...(activeTrip.routeId ? { routeId: activeTrip.routeId } : {}),
      },
    });
  };

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dockAnchor,
        { paddingBottom: bottomInset },
      ]}
    >
      {activeTrip ? (
        <GlassSurface
          borderRadius={999}
          intensity={42}
          style={[
            styles.activeTripWrap,
            { maxWidth: theme.layout.maxContentWidth - 32 },
          ]}
          contentStyle={styles.activeTripContent}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Return to live trip. Next stop ${activeTrip.nextStopName}`}
            onPress={handleOpenActiveTrip}
            style={styles.activeTripTap}
          >
            <View
              style={[
                styles.tripDot,
                { backgroundColor: activeTrip.lineColor },
              ]}
            />
            <AppText
              variant="caption"
              tone="primary"
              numberOfLines={1}
              style={styles.activeTripText}
            >
              {`Next: ${activeTrip.nextStopName} · ${activeTrip.remainingStops} stop${
                activeTrip.remainingStops === 1 ? '' : 's'
              } left`}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss active trip indicator"
            onPress={() => {
              selectionTick();
              clearActiveTrip();
            }}
            hitSlop={10}
            style={styles.tripCloseBtn}
          >
            <Ionicons
              name="close"
              size={16}
              color={theme.colors.textSecondary}
            />
          </Pressable>
        </GlassSurface>
      ) : null}

      <GlassSurface
        borderRadius={28}
        intensity={44}
        style={[
          styles.pillShell,
          { maxWidth: theme.layout.maxContentWidth - 24 },
        ]}
        contentStyle={styles.inner}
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
            selectionTick();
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
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  dockAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
  },
  activeTripWrap: {
    width: '100%',
  },
  activeTripContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 8,
    gap: 8,
  },
  activeTripTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tripDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    flexShrink: 0,
  },
  activeTripText: {
    flex: 1,
    fontWeight: '600',
  },
  tripCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillShell: {
    width: '100%',
  },
  inner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 50,
  },
  iconWrapper: {
    width: 54,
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
