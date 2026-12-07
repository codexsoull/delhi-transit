import { StyleSheet, Text, View } from 'react-native';

import {
  getMetroLineToken,
  resolveMetroLineTokenId,
  type MetroLineTokenId,
} from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';

export interface StationLineBadgesProps {
  readonly lineIds: readonly string[];
  readonly lineCodes?: readonly (string | null)[];
  readonly compact?: boolean;
  readonly maxVisible?: number;
}

/**
 * Renders deduplicated high-contrast colored metro line pills using METRO_LINE_TOKENS.
 */
export function StationLineBadges({
  lineIds,
  lineCodes,
  compact = false,
  maxVisible = 4,
}: StationLineBadgesProps) {
  const { theme } = useTheme();

  const resolvedTokens: { readonly id: MetroLineTokenId; readonly label: string }[] = [];
  const seen = new Set<MetroLineTokenId>();

  for (let i = 0; i < lineIds.length; i += 1) {
    const lineId = lineIds[i] ?? '';
    const lineCode = lineCodes?.[i] ?? null;
    const tokenId = resolveMetroLineTokenId(lineCode, lineId);
    if (seen.has(tokenId)) {
      continue;
    }
    seen.add(tokenId);
    const token = getMetroLineToken(tokenId);
    resolvedTokens.push({
      id: tokenId,
      label: token.label,
    });
  }

  if (resolvedTokens.length === 0) {
    return null;
  }

  const visible = resolvedTokens.slice(0, maxVisible);
  const overflowCount = resolvedTokens.length - visible.length;

  return (
    <View style={styles.row}>
      {visible.map((item) => {
        const token = getMetroLineToken(item.id);
        return (
          <View
            key={item.id}
            style={[
              styles.pill,
              compact ? styles.pillCompact : styles.pillRegular,
              {
                backgroundColor: token.color,
                borderRadius: theme.radii.pill,
              },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                compact ? styles.textCompact : styles.textRegular,
                { color: token.textOnColor },
              ]}
            >
              {item.label}
            </Text>
          </View>
        );
      })}
      {overflowCount > 0 ? (
        <View
          style={[
            styles.pill,
            compact ? styles.pillCompact : styles.pillRegular,
            {
              backgroundColor: theme.colors.surfaceContainerHigh,
              borderRadius: theme.radii.pill,
            },
          ]}
        >
          <Text
            style={[
              compact ? styles.textCompact : styles.textRegular,
              { color: theme.colors.textSecondary },
            ]}
          >
            {`+${overflowCount}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  pill: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillCompact: {
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  pillRegular: {
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  textCompact: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  textRegular: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
});
