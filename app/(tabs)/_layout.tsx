import { useRef, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { BlurTargetView } from 'expo-blur';
import { Tabs } from 'expo-router';

import { BottomTabBar } from '@/components/navigation/BottomTabBar';
import { BlurTargetProvider } from '@/components/ui/BlurTargetContext';
import { useTheme } from '@/hooks/useTheme';
import { PRIMARY_TABS } from '@/types/navigation';

export default function TabsLayout() {
  const { theme } = useTheme();
  const blurTargetRef = useRef<ComponentRef<typeof View>>(null);

  return (
    <BlurTargetProvider value={blurTargetRef}>
      <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
        <Tabs
          tabBar={(props) => <BottomTabBar {...props} />}
          screenOptions={{
            headerShown: false,
            sceneStyle: {
              backgroundColor: theme.colors.background,
            },
          }}
        >
          {PRIMARY_TABS.map((tab) => (
            <Tabs.Screen
              key={tab.name}
              name={tab.name}
              options={{
                title: tab.title,
                tabBarAccessibilityLabel: tab.accessibilityLabel,
              }}
            />
          ))}
        </Tabs>
      </View>
    </BlurTargetProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});

export { BlurTargetView };
