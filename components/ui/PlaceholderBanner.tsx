import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { Badge } from '@/components/ui/Badge';
import { useTheme } from '@/hooks/useTheme';

export interface PlaceholderBannerProps {
  title: string;
  description: string;
  tag?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Clearly marks surfaces that await validated authoritative transit datasets.
 */
export function PlaceholderBanner({
  title,
  description,
  tag = 'DEV PLACEHOLDER',
  style,
}: PlaceholderBannerProps) {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.placeholderBackground,
          borderColor: theme.colors.placeholderBorder,
          borderRadius: theme.radii.lg,
          padding: theme.spacing.lg,
        },
        style,
      ]}
    >
      <Badge label={tag} tone="neutral" />
      <AppText variant="section" style={{ marginTop: theme.spacing.sm }}>
        {title}
      </AppText>
      <AppText
        variant="caption"
        tone="secondary"
        style={{ marginTop: theme.spacing.xs }}
      >
        {description}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderStyle: 'dashed',
  },
});
