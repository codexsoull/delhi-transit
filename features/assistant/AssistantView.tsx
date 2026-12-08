import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { router } from 'expo-router';

import { AppText, Badge, Button, Card, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import {
  enhanceWithGemini,
  GEMINI_API_KEY_SETTING,
} from '@/services/assistant/geminiClient';
import { parseAssistantIntent } from '@/services/assistant/intentParser';
import { answerAssistantQuery } from '@/services/assistant/offlineAssistantEngine';
import type {
  AssistantActionLink,
  AssistantDataProvider,
  AssistantResponse,
} from '@/services/assistant/types';
import type { GeoCoordinates } from '@/services/location/nearbyStations';
import {
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type { SnapshotState } from '@/services/storage/types';
import {
  expoUserDataRepository,
  subscribeToUserDataChanges,
} from '@/services/storage/userDataRepository';

interface ChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly response?: AssistantResponse;
}

const STARTER_PROMPTS: readonly string[] = [
  'Route from Rajiv Chowk to Botanical Garden',
  'Which gate at Rajiv Chowk for Palika Bazaar?',
  'First and last metro at Kashmere Gate',
  'Route from Rajiv Chowk to Hauz Khas avoiding Yellow line',
  'Nearest metro station near me',
];

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return 'Configured';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

async function resolveCurrentCoordsOnDemand(): Promise<GeoCoordinates | null> {
  try {
    const existing = await Location.getForegroundPermissionsAsync();
    let granted = existing.status === 'granted';
    if (!granted && existing.canAskAgain) {
      const requested = await Location.requestForegroundPermissionsAsync();
      granted = requested.status === 'granted';
    }
    if (!granted) return null;

    const lastKnown = await Location.getLastKnownPositionAsync();
    if (lastKnown) {
      return {
        latitude: lastKnown.coords.latitude,
        longitude: lastKnown.coords.longitude,
      };
    }

    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
    };
  } catch {
    return null;
  }
}

export function AssistantView() {
  const { theme } = useTheme();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const messageSeqRef = useRef(0);

  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [provider, setProvider] = useState<AssistantDataProvider | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);

  const [savedApiKey, setSavedApiKey] = useState<string | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [showSettings, setShowSettings] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);

  const loadSnapshotAndSettings = useCallback(async () => {
    const [state, key] = await Promise.all([
      getActiveSnapshotState(),
      expoUserDataRepository.getUserSetting(GEMINI_API_KEY_SETTING).catch(() => null),
    ]);
    setSnapshotState(state);
    setSavedApiKey(key);

    if (state.status !== 'ready') {
      setProvider(null);
      setProviderError(null);
      return;
    }

    try {
      const [graph, fareRules, stations, aliases, gates, facilities] =
        await Promise.all([
          offlineTransitRepository.loadGraphSnapshot(),
          offlineTransitRepository.getFareRules(),
          offlineTransitRepository.listAllStations(),
          offlineTransitRepository.listAllStationAliases(),
          offlineTransitRepository.listAllStationGates(),
          offlineTransitRepository.listAllStationFacilities(),
        ]);

      setProvider({
        graph,
        fareRules,
        stations,
        aliases,
        gates,
        facilities,
        getStationTimings: (stationId) =>
          offlineTransitRepository.getStationTimings(stationId),
      });
      setProviderError(null);
    } catch (err: unknown) {
      setProvider(null);
      setProviderError(
        err instanceof Error
          ? err.message
          : 'Unable to load active snapshot data for Ask AI.',
      );
    }
  }, []);

  useEffect(() => {
    loadSnapshotAndSettings();
    const unsubSnap = subscribeToSnapshotChanges(loadSnapshotAndSettings);
    const unsubUser = subscribeToUserDataChanges(() => {
      expoUserDataRepository
        .getUserSetting(GEMINI_API_KEY_SETTING)
        .then(setSavedApiKey)
        .catch(() => undefined);
    });
    return () => {
      unsubSnap();
      unsubUser();
    };
  }, [loadSnapshotAndSettings]);

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    });
  }, []);

  const handleSaveApiKey = async () => {
    const clean = apiKeyDraft.trim();
    if (!clean) return;
    await expoUserDataRepository.setUserSetting(GEMINI_API_KEY_SETTING, clean);
    setSavedApiKey(clean);
    setApiKeyDraft('');
    setShowSettings(false);
  };

  const handleClearApiKey = async () => {
    await expoUserDataRepository.setUserSetting(GEMINI_API_KEY_SETTING, null);
    setSavedApiKey(null);
    setApiKeyDraft('');
  };

  const handleActionPress = (action: AssistantActionLink) => {
    switch (action.kind) {
      case 'OPEN_ROUTE':
        router.push({
          pathname: '/route-results',
          params: {
            originStationId: action.originStationId,
            destinationStationId: action.destinationStationId,
            preference: action.preference,
            ...(action.excludeLineIds && action.excludeLineIds.length > 0
              ? { excludeLineIds: action.excludeLineIds.join(',') }
              : {}),
          },
        });
        return;
      case 'START_LIVE_JOURNEY':
        router.push({
          pathname: '/live-journey',
          params: {
            originStationId: action.originStationId,
            destinationStationId: action.destinationStationId,
            preference: action.preference,
            ...(action.excludeLineIds && action.excludeLineIds.length > 0
              ? { excludeLineIds: action.excludeLineIds.join(',') }
              : {}),
          },
        });
        return;
      case 'OPEN_STATION':
        router.push({
          pathname: '/station-details',
          params: {
            stationId: action.stationId,
            ...(action.exitQuery ? { exitQuery: action.exitQuery } : {}),
          },
        });
        return;
      case 'OPEN_MAP':
        router.push('/(tabs)/map');
        return;
      case 'OPEN_URL':
        Linking.openURL(action.url).catch(() => undefined);
        return;
    }
  };

  const sendQuery = async (rawText: string) => {
    const query = rawText.trim();
    if (!query || !provider || thinking) return;

    const userMsgId = `u-${++messageSeqRef.current}`;
    setMessages((prev) => [...prev, { id: userMsgId, role: 'user', text: query }]);
    setDraft('');
    setThinking(true);
    scrollToBottom();

    try {
      const parsed = parseAssistantIntent(query);
      let userCoords: GeoCoordinates | null = null;
      if (parsed.kind === 'NEARBY_STATIONS') {
        userCoords = await resolveCurrentCoordsOnDemand();
      }

      const offlineResponse = await answerAssistantQuery(query, provider, {
        userCoords,
      });

      const finalResponse = savedApiKey
        ? await enhanceWithGemini({
            userQuery: query,
            offlineResponse,
            apiKey: savedApiKey,
          })
        : offlineResponse;

      const assistantMsgId = `a-${++messageSeqRef.current}`;
      setMessages((prev) => [
        ...prev,
        {
          id: assistantMsgId,
          role: 'assistant',
          text: finalResponse.summaryText,
          response: finalResponse,
        },
      ]);
      scrollToBottom();
    } catch (err: unknown) {
      const errMsgId = `a-${++messageSeqRef.current}`;
      setMessages((prev) => [
        ...prev,
        {
          id: errMsgId,
          role: 'assistant',
          text:
            err instanceof Error
              ? `Unable to answer from offline snapshot: ${err.message}`
              : 'Unable to answer that query right now.',
        },
      ]);
      scrollToBottom();
    } finally {
      setThinking(false);
    }
  };

  const isSnapshotReady = snapshotState?.status === 'ready' && provider !== null;
  const geminiEnabled = Boolean(savedApiKey);

  return (
    <Screen
      title="Ask AI"
      subtitle="Offline-first metro assistant"
      scrollable={false}
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle AI mode and Gemini key settings"
          onPress={() => setShowSettings((prev) => !prev)}
          style={styles.headerAction}
        >
          <Badge
            label={geminiEnabled ? 'GEMINI + OFFLINE' : 'OFFLINE AI'}
            tone={geminiEnabled ? 'accent' : 'neutral'}
          />
        </Pressable>
      }
      contentStyle={styles.screenContent}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flexContainer}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 24 : 0}
      >
        {showSettings ? (
          <Card
            variant="subtle"
            style={{ marginBottom: theme.spacing.md, gap: theme.spacing.sm }}
          >
            <View style={styles.settingsHeader}>
              <View style={{ flex: 1 }}>
                <AppText variant="bodyMedium">Optional Online Gemini Mode</AppText>
                <AppText variant="caption" tone="secondary">
                  {geminiEnabled && savedApiKey
                    ? `Active (${maskApiKey(savedApiKey)}). Replies still verify all routes, fares & timings offline first.`
                    : 'Currently 100% offline. Optionally add a personal Gemini API key to rephrase grounded answers more naturally online.'}
                </AppText>
              </View>
            </View>

            <View style={styles.keyInputRow}>
              <TextInput
                value={apiKeyDraft}
                onChangeText={setApiKeyDraft}
                placeholder="Paste Gemini API key (optional)"
                placeholderTextColor={theme.colors.textTertiary}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.keyInput,
                  {
                    color: theme.colors.textPrimary,
                    backgroundColor: theme.colors.surfaceContainer,
                    borderColor: theme.colors.border,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              />
              <Button
                label="Save"
                onPress={handleSaveApiKey}
                disabled={apiKeyDraft.trim().length === 0}
              />
            </View>

            <View style={styles.settingsFooter}>
              <AppText variant="caption" tone="tertiary" style={{ flex: 1 }}>
                Stored only on this device. Falls back offline anytime.
              </AppText>
              {geminiEnabled ? (
                <Pressable onPress={handleClearApiKey} hitSlop={8}>
                  <AppText
                    variant="caption"
                    tone="accent"
                    style={{ fontWeight: '600' }}
                  >
                    Remove Key
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </Card>
        ) : null}

        {!isSnapshotReady ? (
          <Card variant="subtle">
            <AppText variant="section">Assistant Awaits Snapshot</AppText>
            <AppText
              variant="caption"
              tone="secondary"
              style={{
                marginTop: theme.spacing.xs,
                marginBottom: theme.spacing.md,
              }}
            >
              {providerError ??
                'Install or sync an offline transit snapshot in Profile so Ask AI can look up routes, fares, exit gates, facilities, and schedules.'}
            </AppText>
            <Button
              label="Open Profile"
              variant="secondary"
              onPress={() => router.push('/(tabs)/profile')}
            />
          </Card>
        ) : (
          <>
            <ScrollView
              ref={scrollRef}
              style={styles.chatScroll}
              contentContainerStyle={styles.chatContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {messages.length === 0 ? (
                <View style={{ gap: theme.spacing.md }}>
                  <Card variant="subtle" style={{ gap: theme.spacing.xs }}>
                    <AppText variant="bodyMedium">
                      Grounded Offline Metro Assistant
                    </AppText>
                    <AppText variant="caption" tone="secondary">
                      Every route, shortest-path fare, exit gate, timing, and parking
                      detail is computed strictly from your active offline snapshot —
                      never guessed. Works completely underground.
                    </AppText>
                  </Card>

                  <View style={{ gap: theme.spacing.sm }}>
                    <AppText variant="label" tone="tertiary">
                      TRY ASKING
                    </AppText>
                    {STARTER_PROMPTS.map((prompt) => (
                      <Pressable
                        key={prompt}
                        accessibilityRole="button"
                        onPress={() => sendQuery(prompt)}
                        style={({ pressed }) => [
                          styles.starterChip,
                          {
                            backgroundColor: pressed
                              ? theme.colors.surfaceContainerHigh
                              : theme.colors.surfaceContainer,
                            borderColor: theme.colors.border,
                            borderRadius: theme.radii.md,
                          },
                        ]}
                      >
                        <Ionicons
                          name="sparkles-outline"
                          size={15}
                          color={theme.colors.accent}
                        />
                        <AppText
                          variant="caption"
                          tone="primary"
                          style={{ flex: 1 }}
                        >
                          {prompt}
                        </AppText>
                        <Ionicons
                          name="arrow-forward"
                          size={14}
                          color={theme.colors.textTertiary}
                        />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : (
                <>
                  <View style={styles.transcriptToolbar}>
                    <AppText variant="caption" tone="tertiary">
                      {`${messages.length} message${messages.length === 1 ? '' : 's'}`}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setMessages([])}
                      hitSlop={8}
                    >
                      <AppText
                        variant="caption"
                        tone="accent"
                        style={{ fontWeight: '600' }}
                      >
                        Clear chat
                      </AppText>
                    </Pressable>
                  </View>

                  {messages.map((msg) => {
                    if (msg.role === 'user') {
                      return (
                        <View
                          key={msg.id}
                          style={[
                            styles.userBubble,
                            {
                              backgroundColor: theme.colors.primaryAction,
                              borderRadius: theme.radii.lg,
                            },
                          ]}
                        >
                          <AppText
                            variant="body"
                            style={{ color: theme.colors.onPrimaryAction }}
                          >
                            {msg.text}
                          </AppText>
                        </View>
                      );
                    }

                    const resp = msg.response;
                    return (
                      <Card
                        key={msg.id}
                        style={[
                          styles.assistantCard,
                          { gap: theme.spacing.sm },
                        ]}
                      >
                        <View style={styles.bubbleHeader}>
                          <Badge
                            label={
                              resp?.usedGemini
                                ? 'OFFLINE + GEMINI'
                                : 'OFFLINE SNAPSHOT'
                            }
                            tone={resp?.usedGemini ? 'accent' : 'neutral'}
                          />
                        </View>

                        <AppText variant="body" tone="primary">
                          {msg.text}
                        </AppText>

                        {resp && resp.facts.length > 0 ? (
                          <View
                            style={[
                              styles.factsBox,
                              {
                                backgroundColor: theme.colors.surfaceContainer,
                                borderColor: theme.colors.border,
                                borderRadius: theme.radii.sm,
                              },
                            ]}
                          >
                            {resp.facts.map((fact) => (
                              <View key={`${fact.label}:${fact.value}`} style={styles.factRow}>
                                <AppText
                                  variant="caption"
                                  tone="tertiary"
                                  style={styles.factLabel}
                                >
                                  {fact.label}
                                </AppText>
                                <AppText
                                  variant="caption"
                                  tone="primary"
                                  style={styles.factValue}
                                >
                                  {fact.value}
                                </AppText>
                              </View>
                            ))}
                          </View>
                        ) : null}

                        {resp && resp.actions.length > 0 ? (
                          <View style={styles.actionsRow}>
                            {resp.actions.map((action) => (
                              <Pressable
                                key={`${action.kind}:${action.label}`}
                                accessibilityRole="button"
                                onPress={() => handleActionPress(action)}
                                style={({ pressed }) => [
                                  styles.actionChip,
                                  {
                                    backgroundColor: pressed
                                      ? theme.colors.surfaceContainerHigh
                                      : theme.colors.accentSoft,
                                    borderColor: theme.colors.borderStrong,
                                    borderRadius: theme.radii.pill,
                                  },
                                ]}
                              >
                                <AppText
                                  variant="caption"
                                  tone="accent"
                                  style={{ fontWeight: '600' }}
                                >
                                  {action.label}
                                </AppText>
                                <Ionicons
                                  name="arrow-forward"
                                  size={12}
                                  color={theme.colors.accent}
                                />
                              </Pressable>
                            ))}
                          </View>
                        ) : null}
                      </Card>
                    );
                  })}

                  {thinking ? (
                    <Card variant="subtle" style={{ alignSelf: 'flex-start' }}>
                      <AppText variant="caption" tone="secondary">
                        Checking offline snapshot...
                      </AppText>
                    </Card>
                  ) : null}
                </>
              )}
            </ScrollView>

            <View
              style={[
                styles.composerBar,
                {
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surfaceContainer,
                  borderRadius: theme.radii.lg,
                },
              ]}
            >
              <TextInput
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={() => sendQuery(draft)}
                placeholder="Ask route, exit gate, timing, or parking..."
                placeholderTextColor={theme.colors.textTertiary}
                returnKeyType="send"
                style={[styles.composerInput, { color: theme.colors.textPrimary }]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send question"
                disabled={thinking || draft.trim().length === 0}
                onPress={() => sendQuery(draft)}
                style={({ pressed }) => [
                  styles.sendButton,
                  {
                    backgroundColor:
                      draft.trim().length === 0 || thinking
                        ? theme.colors.surfaceContainerHigh
                        : pressed
                          ? theme.colors.primaryAction
                          : theme.colors.accent,
                  },
                ]}
              >
                <Ionicons
                  name="send"
                  size={16}
                  color={
                    draft.trim().length === 0 || thinking
                      ? theme.colors.textTertiary
                      : theme.colors.onPrimaryAction
                  }
                />
              </Pressable>
            </View>
          </>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    flex: 1,
    paddingBottom: 12,
  },
  flexContainer: {
    flex: 1,
  },
  headerAction: {
    alignSelf: 'flex-start',
  },
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  keyInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  keyInput: {
    flex: 1,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  settingsFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  chatScroll: {
    flex: 1,
  },
  chatContent: {
    gap: 12,
    paddingBottom: 16,
  },
  starterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderWidth: 1,
  },
  transcriptToolbar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '86%',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  assistantCard: {
    alignSelf: 'stretch',
  },
  bubbleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  factsBox: {
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  factRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  factLabel: {
    flexShrink: 0,
  },
  factValue: {
    flex: 1,
    textAlign: 'right',
    fontWeight: '500',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 2,
  },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 1,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 8,
    marginTop: 8,
  },
  composerInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 6,
  },
  sendButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
