import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, GlassSurface } from '@/components/ui';
import type { BlurTargetRef } from '@/components/ui/BlurTargetContext';
import { useTheme } from '@/hooks/useTheme';
import { submitAppFeedback } from '@/services/feedback/feedbackRuntime';
import {
  FEEDBACK_CATEGORIES,
  MAX_FEEDBACK_MESSAGE_LENGTH,
  validateFeedbackMessage,
  type FeedbackCategory,
} from '@/services/feedback/feedbackService';
import { impactLight, selectionTick } from '@/utils/haptics';

export interface FeedbackSheetProps {
  readonly visible: boolean;
  readonly defaultCategory: FeedbackCategory;
  readonly contextLabel?: string;
  readonly blurTarget: BlurTargetRef | null;
  readonly onClose: () => void;
}

type SubmitFeedbackState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sent' }
  | { readonly kind: 'queued' }
  | { readonly kind: 'error'; readonly message: string };

/**
 * In-tree Floating Glass Feedback Sheet backed by Google Forms with automatic
 * offline queueing. Intentionally NOT a React Native `<Modal>` so Android
 * `BlurTargetView` + `dimezisBlurView` stays active.
 */
export function FeedbackSheet({
  visible,
  defaultCategory,
  contextLabel,
  blurTarget,
  onClose,
}: FeedbackSheetProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState<FeedbackCategory>(defaultCategory);
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitState, setSubmitState] = useState<SubmitFeedbackState>({
    kind: 'idle',
  });

  useEffect(() => {
    if (visible) {
      setCategory(defaultCategory);
      setMessage('');
      setContact('');
      setSubmitting(false);
      setSubmitState({ kind: 'idle' });
    }
  }, [defaultCategory, visible]);

  if (!visible) {
    return null;
  }

  const trimmedLen = message.trim().length;
  const isDone = submitState.kind === 'sent' || submitState.kind === 'queued';

  const handleClose = () => {
    Keyboard.dismiss();
    onClose();
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const validation = validateFeedbackMessage(message);
    if (!validation.valid) {
      setSubmitState({
        kind: 'error',
        message: validation.error ?? 'Please enter a message.',
      });
      return;
    }

    Keyboard.dismiss();
    impactLight();
    setSubmitting(true);
    setSubmitState({ kind: 'idle' });

    const result = await submitAppFeedback({
      category,
      message,
      contact,
      context: contextLabel,
    });

    setSubmitting(false);
    if (result.status === 'sent') {
      setSubmitState({ kind: 'sent' });
      return;
    }
    if (result.status === 'queued') {
      setSubmitState({ kind: 'queued' });
      return;
    }
    setSubmitState({ kind: 'error', message: result.error });
  };

  return (
    <View style={styles.overlayRoot} accessibilityViewIsModal>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close feedback sheet"
        onPress={handleClose}
        style={[
          styles.backdrop,
          {
            backgroundColor:
              theme.mode === 'dark'
                ? 'rgba(0, 0, 0, 0.56)'
                : 'rgba(17, 17, 20, 0.34)',
          },
        ]}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        pointerEvents="box-none"
        style={styles.kav}
      >
        <View
          style={[
            styles.sheetOuter,
            {
              paddingBottom: Math.max(insets.bottom, 16),
              maxWidth: theme.layout.maxContentWidth,
            },
          ]}
        >
          <GlassSurface
            blurTarget={blurTarget}
            borderRadius={24}
            intensity={52}
            contentStyle={styles.sheetContent}
          >
            <View style={styles.headerRow}>
              <AppText variant="section" tone="primary">
                Send Feedback
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close feedback sheet"
                onPress={handleClose}
                style={({ pressed }) => [
                  styles.closeBtn,
                  { opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <Ionicons
                  name="close"
                  size={20}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
            </View>

            {isDone ? (
              <View style={styles.doneState}>
                <View
                  style={[
                    styles.doneIconWrap,
                    {
                      backgroundColor:
                        submitState.kind === 'sent'
                          ? theme.colors.successSoft
                          : theme.colors.warningSoft,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      submitState.kind === 'sent'
                        ? 'checkmark-circle'
                        : 'cloud-offline-outline'
                    }
                    size={28}
                    color={
                      submitState.kind === 'sent'
                        ? theme.colors.successText
                        : theme.colors.warningText
                    }
                  />
                </View>
                <AppText
                  variant="bodyMedium"
                  tone="primary"
                  style={styles.doneText}
                >
                  {submitState.kind === 'sent'
                    ? 'Thanks! Your feedback was sent.'
                    : "Saved offline — will send automatically when you're back online."}
                </AppText>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Done"
                  onPress={handleClose}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    {
                      backgroundColor: pressed
                        ? theme.colors.primaryActionPressed
                        : theme.colors.primaryActionBg,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <AppText
                    variant="labelLg"
                    style={{ color: theme.colors.primaryActionText }}
                  >
                    Done
                  </AppText>
                </Pressable>
              </View>
            ) : (
              <ScrollView
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.formScroll}
              >
                {contextLabel ? (
                  <View
                    style={[
                      styles.contextChip,
                      {
                        backgroundColor: theme.colors.surfaceContainer,
                        borderColor: theme.colors.hairline,
                        borderRadius: theme.radii.sm,
                      },
                    ]}
                  >
                    <Ionicons
                      name="pricetag-outline"
                      size={13}
                      color={theme.colors.textSecondary}
                    />
                    <AppText
                      variant="caption"
                      tone="secondary"
                      numberOfLines={2}
                      style={{ flex: 1 }}
                    >
                      {`About: ${contextLabel}`}
                    </AppText>
                  </View>
                ) : null}

                <View style={styles.categoryWrap} accessibilityRole="radiogroup">
                  {FEEDBACK_CATEGORIES.map((cat) => {
                    const selected = category === cat;
                    return (
                      <Pressable
                        key={cat}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          selectionTick();
                          setCategory(cat);
                        }}
                        style={[
                          styles.categoryPill,
                          {
                            backgroundColor: selected
                              ? theme.colors.primaryActionBg
                              : theme.colors.surfaceContainer,
                            borderColor: selected
                              ? 'transparent'
                              : theme.colors.borderStrong,
                            borderRadius: theme.radii.pill,
                          },
                        ]}
                      >
                        <AppText
                          variant="label"
                          style={{
                            color: selected
                              ? theme.colors.primaryActionText
                              : theme.colors.textPrimary,
                            fontWeight: selected ? '600' : '500',
                          }}
                        >
                          {cat}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.fieldGroup}>
                  <TextInput
                    value={message}
                    onChangeText={(text) => {
                      setMessage(text);
                      if (submitState.kind === 'error') {
                        setSubmitState({ kind: 'idle' });
                      }
                    }}
                    placeholder="Tell us what looked off or what would help..."
                    placeholderTextColor={theme.colors.textSecondary}
                    multiline
                    maxLength={MAX_FEEDBACK_MESSAGE_LENGTH}
                    textAlignVertical="top"
                    editable={!submitting}
                    style={[
                      styles.messageInput,
                      {
                        color: theme.colors.textPrimary,
                        backgroundColor: theme.colors.surface,
                        borderColor:
                          submitState.kind === 'error'
                            ? theme.colors.danger
                            : theme.colors.borderStrong,
                        borderRadius: theme.radii.md,
                      },
                    ]}
                  />
                  <View style={styles.metaLine}>
                    <AppText
                      variant="caption"
                      style={{
                        flex: 1,
                        color:
                          submitState.kind === 'error'
                            ? theme.colors.danger
                            : theme.colors.textSecondary,
                      }}
                    >
                      {submitState.kind === 'error' ? submitState.message : ''}
                    </AppText>
                    <AppText variant="label" tone="secondary" tabular>
                      {`${trimmedLen} / ${MAX_FEEDBACK_MESSAGE_LENGTH}`}
                    </AppText>
                  </View>
                </View>

                <TextInput
                  value={contact}
                  onChangeText={setContact}
                  placeholder="Email or @handle (optional)"
                  placeholderTextColor={theme.colors.textSecondary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!submitting}
                  style={[
                    styles.contactInput,
                    {
                      color: theme.colors.textPrimary,
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.borderStrong,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                />

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Submit feedback"
                  accessibilityState={{ disabled: submitting }}
                  disabled={submitting}
                  onPress={handleSubmit}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    {
                      backgroundColor: pressed
                        ? theme.colors.primaryActionPressed
                        : theme.colors.primaryActionBg,
                      borderRadius: theme.radii.md,
                      opacity: submitting ? 0.72 : 1,
                    },
                  ]}
                >
                  {submitting ? (
                    <ActivityIndicator
                      size="small"
                      color={theme.colors.primaryActionText}
                    />
                  ) : (
                    <AppText
                      variant="labelLg"
                      style={{ color: theme.colors.primaryActionText }}
                    >
                      Send Feedback
                    </AppText>
                  )}
                </Pressable>
              </ScrollView>
            )}
          </GlassSurface>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  overlayRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 999,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  kav: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheetOuter: {
    width: '100%',
    paddingHorizontal: 14,
  },
  sheetContent: {
    padding: 18,
    maxHeight: 540,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  closeBtn: {
    width: 44,
    height: 44,
    marginRight: -10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formScroll: {
    gap: 12,
  },
  contextChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  categoryWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  categoryPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 34,
    borderWidth: 1,
    justifyContent: 'center',
  },
  fieldGroup: {
    gap: 4,
  },
  messageInput: {
    minHeight: 104,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    lineHeight: 21,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  contactInput: {
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  primaryBtn: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  doneState: {
    alignItems: 'center',
    gap: 14,
    paddingVertical: 12,
  },
  doneIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: {
    textAlign: 'center',
    paddingHorizontal: 8,
  },
});
