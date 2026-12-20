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

import { AppText, Button, Card, Divider, Screen } from '@/components/ui';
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
  'Uttam Nagar East to India Gate',
  'Fewest changes: Kashmere Gate to Hauz Khas',
  'Best exit at Rajiv Chowk for Palika Bazaar',
  'First and last metro at Kashmere Gate',
  'Nearest metro station near me',
];

function summarizeFactsStrip(facts: AssistantResponse['facts']): string | null {
  if (facts.length === 0) return null;
  const preferredKeys = [
    'Platform',
    'Est. Time',
    'Changes',
    'Fare (Mon–Sat)',
    'Fare (Sun / Holiday)',
    'Recommended Exit',
    'Lines',
    'Parking',
    'Closest',
  ];
  const picked: string[] = [];
  for (const key of preferredKeys) {
    const match = facts.find((f) => f.label === key);
    if (match) {
      picked.push(match.value);
    }
    if (picked.length >= 3) break;
  }
  if (picked.length === 0) {
    for (const f of facts.slice(0, 3)) {
      picked.push(`${f.label}: ${f.value}`);
    }
  }
  return picked.join(' · ');
}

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
      const [
        graph,
        fareRules,
        stations,
        aliases,
        gates,
        facilities,
        platforms,
        amenities,
      ] = await Promise.all([
        offlineTransitRepository.loadGraphSnapshot(),
        offlineTransitRepository.getFareRules(),
        offlineTransitRepository.listAllStations(),
        offlineTransitRepository.listAllStationAliases(),
        offlineTransitRepository.listAllStationGates(),
        offlineTransitRepository.listAllStationFacilities(),
        offlineTransitRepository.listAllStationPlatforms(),
        offlineTransitRepository.listAllStationAmenities(),
      ]);

      setProvider({
        graph,
        fareRules,
        stations,
        aliases,
        gates,
        facilities,
        platforms,
        amenities,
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
      title="AI Guide"
      compactHeader
      scrollable={false}
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle AI mode and Gemini key settings"
          onPress={() => setShowSettings((prev) => !prev)}
          hitSlop={8}
          style={({ pressed }) => [
            styles.modeHeaderBtn,
            {
              backgroundColor: pressed
                ? theme.colors.surfacePressed
                : 'transparent',
            },
          ]}
        >
          <View
            style={[
              styles.modeDot,
              {
                backgroundColor: geminiEnabled
                  ? theme.colors.statusPositive
                  : theme.colors.textTertiary,
              },
            ]}
          />
          <AppText variant="caption" tone="secondary" style={{ fontWeight: '500' }}>
            {geminiEnabled ? 'Gemini' : 'Offline'}
          </AppText>
        </Pressable>
      }
      contentStyle={[
        styles.screenContent,
        { paddingBottom: theme.layout.floatingDockOffset },
      ]}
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
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="bodyMedium">Optional Gemini mode</AppText>
                <AppText variant="caption" tone="secondary">
                  {geminiEnabled && savedApiKey
                    ? `Active (${maskApiKey(savedApiKey)}). Routes, fares, and timings stay verified offline.`
                    : 'Runs 100% offline. Add a personal Gemini key to rephrase replies when online.'}
                </AppText>
              </View>
            </View>

            <View style={styles.keyInputRow}>
              <TextInput
                value={apiKeyDraft}
                onChangeText={setApiKeyDraft}
                placeholder="Paste Gemini API key"
                placeholderTextColor={theme.colors.textTertiary}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.keyInput,
                  {
                    color: theme.colors.textPrimary,
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.hairline,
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
                  <AppText variant="caption" tone="primary" style={{ fontWeight: '600' }}>
                    Remove key
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </Card>
        ) : null}

        {!isSnapshotReady ? (
          <Card variant="subtle">
            <AppText variant="section">Metro data required</AppText>
            <AppText
              variant="caption"
              tone="secondary"
              style={{
                marginTop: theme.spacing.xs,
                marginBottom: theme.spacing.md,
              }}
            >
              {providerError ??
                'Download offline metro data in Settings to ask about routes, fares, exits, and timings.'}
            </AppText>
            <Button
              label="Open Settings"
              variant="secondary"
              onPress={() => router.push('/settings')}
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
                <View style={{ gap: theme.spacing.md, paddingTop: 4 }}>
                  <AppText variant="caption" tone="secondary">
                    Ask about routes, fares, exit gates, schedules, or stations near you.
                  </AppText>

                  <View>
                    <AppText
                      variant="label"
                      tone="tertiary"
                      style={{ marginBottom: 8 }}
                    >
                      EXAMPLES
                    </AppText>
                    <Divider />
                    {STARTER_PROMPTS.map((prompt) => (
                      <View key={prompt}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => sendQuery(prompt)}
                          style={({ pressed }) => [
                            styles.starterRow,
                            {
                              backgroundColor: pressed
                                ? theme.colors.surfacePressed
                                : 'transparent',
                            },
                          ]}
                        >
                          <AppText variant="body" tone="primary" style={{ flex: 1 }}>
                            {prompt}
                          </AppText>
                          <Ionicons
                            name="arrow-forward"
                            size={15}
                            color={theme.colors.textTertiary}
                          />
                        </Pressable>
                        <Divider />
                      </View>
                    ))}
                  </View>
                </View>
              ) : (
                <>
                  <View style={styles.transcriptToolbar}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setMessages([])}
                      hitSlop={8}
                    >
                      <AppText variant="caption" tone="secondary" style={{ fontWeight: '500' }}>
                        Clear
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
                              backgroundColor: theme.colors.surfaceElevated,
                              borderRadius: theme.radii.lg,
                            },
                          ]}
                        >
                          <AppText variant="body" tone="primary">
                            {msg.text}
                          </AppText>
                        </View>
                      );
                    }

                    const resp = msg.response;
                    const stripText = resp ? summarizeFactsStrip(resp.facts) : null;
                    return (
                      <View key={msg.id} style={styles.assistantTurn}>
                        <AppText variant="body" tone="primary">
                          {msg.text}
                        </AppText>

                        {stripText ? (
                          <View
                            style={[
                              styles.summaryStrip,
                              { borderColor: theme.colors.hairline },
                            ]}
                          >
                            <AppText variant="caption" tone="secondary" tabular>
                              {stripText}
                            </AppText>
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
                                  styles.inlineAction,
                                  { opacity: pressed ? 0.6 : 1 },
                                ]}
                              >
                                <AppText
                                  variant="caption"
                                  tone="primary"
                                  style={{ fontWeight: '600' }}
                                >
                                  {`${action.label} →`}
                                </AppText>
                              </Pressable>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    );
                  })}

                  {thinking ? (
                    <AppText variant="caption" tone="tertiary">
                      Checking offline data...
                    </AppText>
                  ) : null}
                </>
              )}
            </ScrollView>

            <View
              style={[
                styles.composerBar,
                {
                  borderColor: theme.colors.hairline,
                  backgroundColor: theme.colors.surfaceElevated,
                  borderRadius: theme.radii.lg,
                },
              ]}
            >
              <TextInput
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={() => sendQuery(draft)}
                placeholder="Ask about routes, exits, or timings"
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
                          ? theme.colors.primaryActionPressed
                          : theme.colors.primaryActionBg,
                  },
                ]}
              >
                <Ionicons
                  name="send"
                  size={15}
                  color={
                    draft.trim().length === 0 || thinking
                      ? theme.colors.textTertiary
                      : theme.colors.primaryActionText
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
  modeHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 999,
  },
  modeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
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
    borderWidth: StyleSheet.hairlineWidth,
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
    gap: 16,
    paddingBottom: 16,
  },
  starterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 13,
    paddingHorizontal: 2,
  },
  transcriptToolbar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '84%',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  assistantTurn: {
    alignSelf: 'stretch',
    gap: 8,
    paddingRight: 12,
  },
  summaryStrip: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 7,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
    paddingTop: 2,
  },
  inlineAction: {
    paddingVertical: 4,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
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
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
