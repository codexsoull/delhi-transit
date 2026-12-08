import { Text, type StyleProp, type TextProps, type TextStyle } from 'react-native';

import { TABULAR_NUMS_STYLE, type ColorPalette, type TYPOGRAPHY } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

export type TextVariant = keyof typeof TYPOGRAPHY;
export type TextTone =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'accent'
  | 'onAccent'
  | 'positive'
  | 'warning';

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  tone?: TextTone;
  tabular?: boolean;
  style?: StyleProp<TextStyle>;
}

function resolveToneColor(colors: ColorPalette, tone: TextTone): string {
  switch (tone) {
    case 'primary':
      return colors.textPrimary;
    case 'secondary':
      return colors.textSecondary;
    case 'tertiary':
      return colors.textTertiary;
    case 'accent':
      return colors.accentText;
    case 'onAccent':
      return colors.textOnAccent;
    case 'positive':
      return colors.statusPositive;
    case 'warning':
      return colors.statusWarning;
  }
}

export function AppText({
  variant = 'body',
  tone = 'primary',
  tabular = false,
  style,
  ...rest
}: AppTextProps) {
  const { theme } = useTheme();
  const typographyStyle = theme.typography[variant];
  const color = resolveToneColor(theme.colors, tone);

  return (
    <Text
      {...rest}
      style={[
        typographyStyle,
        { color },
        tabular ? TABULAR_NUMS_STYLE : undefined,
        style,
      ]}
    />
  );
}
