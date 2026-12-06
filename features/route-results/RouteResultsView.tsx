import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AlternativeRouteCard,
  JourneySummary,
  RouteHeader,
  RoutePreferenceSelector,
  RouteTimeline,
  StartJourneyButton,
} from '@/components/journey';
import { AppText } from '@/components/ui';
import {
  DEV_PREFERENCE_DEFAULT_ROUTE_ID,
  DEV_SAMPLE_ROUTES,
  ROUTE_PREFERENCE_OPTIONS,
} from '@/features/route-results/devRouteFixtures';
import { useTheme } from '@/hooks/useTheme';
import type { RoutePreferenceId } from '@/types/transit';

export function RouteResultsView() {
  const { theme } = useTheme();
  const [selectedPreference, setSelectedPreference] =
    useState<RoutePreferenceId>('fastest');
  const [selectedRouteId, setSelectedRouteId] = useState<string>(
    DEV_PREFERENCE_DEFAULT_ROUTE_ID.fastest,
  );
  const [journeyStarted, setJourneyStarted] = useState(false);

  const activeRoute = useMemo(() => {
    return (
      DEV_SAMPLE_ROUTES.find((route) => route.id === selectedRouteId) ??
      DEV_SAMPLE_ROUTES[0]
    );
  }, [selectedRouteId]);

  const alternativeRoutes = useMemo(() => {
    return DEV_SAMPLE_ROUTES.filter((route) => route.id !== activeRoute.id);
  }, [activeRoute.id]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/plan');
    }
  };

  const handleSelectPreference = (preference: RoutePreferenceId) => {
    setSelectedPreference(preference);
    setSelectedRouteId(DEV_PREFERENCE_DEFAULT_ROUTE_ID[preference]);
    setJourneyStarted(false);
  };

  const handleSelectAlternative = (routeId: string) => {
    setSelectedRouteId(routeId);
    setJourneyStarted(false);
  };

  const handleStartJourney = () => {
    setJourneyStarted((prev) => !prev);
  };

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <View
        style={[
          styles.frame,
          { maxWidth: theme.layout.routeResultsMaxWidth },
        ]}
      >
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.headerBlock}>
            <RouteHeader
              originLabel={activeRoute.originLabel}
              destinationLabel={activeRoute.destinationLabel}
              onBack={handleBack}
              showDevBadge={activeRoute.isDevelopmentSample}
            />

            <RoutePreferenceSelector
              options={ROUTE_PREFERENCE_OPTIONS}
              selectedId={selectedPreference}
              onSelect={handleSelectPreference}
            />
          </View>

          <View style={styles.mainContent}>
            <JourneySummary
              durationLabel={activeRoute.durationLabel}
              fareLabel={activeRoute.fareLabel}
              stopsLabel={activeRoute.stopsLabel}
              changesLabel={activeRoute.changesLabel}
            />

            <RouteTimeline steps={activeRoute.steps} />

            <View
              style={[
                styles.alternativesSection,
                { borderTopColor: theme.colors.border },
              ]}
            >
              <AppText
                variant="label"
                tone="secondary"
                style={styles.alternativesTitle}
              >
                Other routes
              </AppText>

              <View>
                {alternativeRoutes.map((route, index) => (
                  <AlternativeRouteCard
                    key={route.id}
                    durationLabel={route.durationLabel}
                    fareLabel={route.fareLabel}
                    descriptor={route.alternativeSummaryDescriptor}
                    showTopDivider={index > 0}
                    onPress={() => handleSelectAlternative(route.id)}
                  />
                ))}
              </View>
            </View>

            {journeyStarted ? (
              <View
                style={[
                  styles.journeyFeedback,
                  {
                    backgroundColor: theme.colors.surfaceContainer,
                    borderColor: theme.colors.border,
                    borderRadius: theme.radii.md,
                  },
                ]}
              >
                <AppText variant="caption" tone="secondary">
                  Development preview: live turn-by-turn metro guidance will
                  begin here once the validated routing engine is connected.
                </AppText>
              </View>
            ) : null}
          </View>
        </ScrollView>

        <StartJourneyButton
          label={journeyStarted ? 'End Preview' : 'Start Journey'}
          onPress={handleStartJourney}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    alignItems: 'center',
  },
  frame: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 20,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 16,
    paddingBottom: 16,
    gap: 32,
  },
  headerBlock: {
    gap: 16,
  },
  mainContent: {
    gap: 32,
  },
  alternativesSection: {
    borderTopWidth: 1,
    paddingTop: 16,
  },
  alternativesTitle: {
    marginBottom: 8,
  },
  journeyFeedback: {
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
});
