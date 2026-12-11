import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Divider } from '@/components/ui';
import { TABULAR_NUMS_STYLE } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

const DMRC_WHATSAPP_TICKET_URL = 'https://wa.me/919650855800?text=Hi';

export interface BuyTicketSheetProps {
  visible: boolean;
  onClose: () => void;
  originLabel: string;
  destinationLabel: string;
  lineNames: readonly string[];
  fareLabel: string;
  fareBreakdownLabel?: string | null;
  includesNmrc?: boolean;
}

/**
 * Monochrome Swiss-minimalist bottom sheet bridging to official DMRC WhatsApp
 * QR ticketing and quick route summary clipboard copy.
 */
export function BuyTicketSheet({
  visible,
  onClose,
  originLabel,
  destinationLabel,
  lineNames,
  fareLabel,
  fareBreakdownLabel,
  includesNmrc = false,
}: BuyTicketSheetProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [copiedToast, setCopiedToast] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setCopiedToast(false);
      setOpenError(null);
    }
  }, [visible]);

  useEffect(() => {
    if (!copiedToast) return;
    const timer = setTimeout(() => setCopiedToast(false), 2200);
    return () => clearTimeout(timer);
  }, [copiedToast]);

  const linesSummary =
    lineNames.length > 0 ? lineNames.join(' → ') : 'Metro route';
  const routeCopyText = `${originLabel} → ${destinationLabel} (${linesSummary}, ${fareLabel})`;

  const handleOpenWhatsApp = async () => {
    setOpenError(null);
    try {
      await Linking.openURL(DMRC_WHATSAPP_TICKET_URL);
    } catch {
      setOpenError(
        'Could not open WhatsApp or browser. Message +91 96508 55800 directly.',
      );
    }
  };

  const handleCopySummary = async () => {
    await Clipboard.setStringAsync(routeCopyText);
    setCopiedToast(true);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close ticket sheet"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />

        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              borderTopColor: theme.colors.hairline,
              paddingBottom: Math.max(insets.bottom, 20),
            },
          ]}
        >
          <View style={styles.headerRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="headlineMd" tone="primary">
                Buy QR Ticket
              </AppText>
              <AppText
                variant="caption"
                tone="secondary"
                numberOfLines={1}
              >
                {`${originLabel} → ${destinationLabel}`}
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close ticket options"
              hitSlop={12}
              onPress={onClose}
              style={({ pressed }) => [
                styles.closeButton,
                {
                  backgroundColor: theme.colors.surfaceElevated,
                  borderRadius: theme.radii.pill,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons
                name="close"
                size={18}
                color={theme.colors.textSecondary}
              />
            </Pressable>
          </View>

          <View
            style={[
              styles.summaryStrip,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.hairline,
                borderRadius: theme.radii.md,
              },
            ]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="caption" tone="secondary" numberOfLines={1}>
                {linesSummary}
              </AppText>
              {fareBreakdownLabel ? (
                <AppText
                  variant="caption"
                  tone="tertiary"
                  tabular
                  numberOfLines={1}
                >
                  {fareBreakdownLabel}
                </AppText>
              ) : null}
            </View>
            <AppText
              variant="section"
              tone="primary"
              style={TABULAR_NUMS_STYLE}
            >
              {fareLabel}
            </AppText>
          </View>

          <View style={styles.actionsList}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open official DMRC WhatsApp ticketing"
              onPress={() => {
                void handleOpenWhatsApp();
              }}
              style={({ pressed }) => [
                styles.primaryAction,
                {
                  backgroundColor: pressed
                    ? theme.colors.primaryActionPressed
                    : theme.colors.primaryActionBg,
                  borderRadius: theme.radii.lg,
                },
              ]}
            >
              <Ionicons
                name="logo-whatsapp"
                size={18}
                color={theme.colors.primaryActionText}
              />
              <View style={{ flex: 1 }}>
                <AppText
                  variant="labelLg"
                  style={{ color: theme.colors.primaryActionText }}
                >
                  DMRC WhatsApp Ticketing
                </AppText>
                <AppText
                  variant="caption"
                  style={{
                    color: theme.colors.primaryActionText,
                    opacity: 0.78,
                  }}
                >
                  Opens official DMRC QR bot (+91 96508 55800)
                </AppText>
              </View>
              <Ionicons
                name="open-outline"
                size={16}
                color={theme.colors.primaryActionText}
              />
            </Pressable>

            <Divider />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy route summary to clipboard"
              onPress={() => {
                void handleCopySummary();
              }}
              style={({ pressed }) => [
                styles.secondaryAction,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfaceElevated
                    : 'transparent',
                  borderRadius: theme.radii.md,
                },
              ]}
            >
              <Ionicons
                name={copiedToast ? 'checkmark-circle-outline' : 'copy-outline'}
                size={18}
                color={theme.colors.textPrimary}
              />
              <View style={{ flex: 1 }}>
                <AppText variant="bodyMedium" tone="primary">
                  {copiedToast ? 'Copied route summary' : 'Copy Route Summary'}
                </AppText>
                <AppText variant="caption" tone="tertiary" numberOfLines={1}>
                  {routeCopyText}
                </AppText>
              </View>
            </Pressable>
          </View>

          {includesNmrc ? (
            <View
              style={[
                styles.operatorNote,
                {
                  backgroundColor: theme.colors.surfaceElevated,
                  borderColor: theme.colors.hairline,
                  borderRadius: theme.radii.md,
                },
              ]}
            >
              <Ionicons
                name="information-circle-outline"
                size={16}
                color={theme.colors.textSecondary}
              />
              <AppText variant="caption" tone="secondary" style={{ flex: 1 }}>
                Noida Aqua Line requires a separate NMRC QR ticket or RuPay NCMC
                card.
              </AppText>
            </View>
          ) : null}

          {openError ? (
            <AppText variant="caption" tone="secondary">
              {openError}
            </AppText>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
  },
  sheet: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 18,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  closeButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionsList: {
    gap: 10,
  },
  primaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  secondaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 6,
    paddingVertical: 10,
  },
  operatorNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
