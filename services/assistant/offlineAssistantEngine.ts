/**
 * Pure TypeScript Offline-First AI Metro Assistant engine.
 *
 * All routes, fares, gates, timings, and facilities come strictly from the
 * active offline SQLite snapshot (zero fabricated transit facts). When
 * real-time telemetry (delays / train positions) or missing snapshot attributes
 * are requested, the engine states the boundary honestly.
 */

import { formatPaiseForDisplay } from '../fares/engine';
import {
  findNearbyStations,
  type GeoCoordinates,
} from '../location/nearbyStations';
import { buildNetworkLineDirectory } from '../network/lineExplorer';
import {
  evaluateSmartRoutes,
  resolveLegTerminalDirection,
  sortEvaluatedRoutes,
} from '../routing/recommendation';
import { NoRouteFoundError, RoutingError } from '../routing/types';
import { parseStructuredFacilities } from '../stations/facilityParser';
import { rankFuzzyStationSearch } from '../stations/fuzzyMatcher';
import { recommendExitGates } from '../stations/gateRecommender';
import { buildDirectionsUrl, findGatesForPlace } from '../stations/lastMile';
import {
  resolveBoardingPlatform,
  resolvePlatformsForDirectionQuery,
} from '../stations/platformResolver';
import {
  formatGateLandmark,
  formatMetroLineName,
} from '../stations/textFormatters';
import type {
  DayType,
  OfflineStationRecord,
  StationPlatformRecord,
  TimingDayType,
} from '../storage/types';
import { parseAssistantIntent } from './intentParser';
import type {
  AnswerAssistantQueryOptions,
  AssistantActionLink,
  AssistantAvailableLine,
  AssistantDataProvider,
  AssistantFactItem,
  AssistantResponse,
  ParsedAssistantIntent,
} from './types';

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDurationMinutes(durationSec: number): string {
  return `${Math.max(1, Math.round(durationSec / 60))} min`;
}

function buildAvailableLines(provider: AssistantDataProvider): AssistantAvailableLine[] {
  const map = new Map<string, string>();
  for (const node of provider.graph.nodes.values()) {
    if (!map.has(node.lineId)) {
      map.set(node.lineId, node.lineCode);
    }
  }
  return [...map.entries()]
    .map(([lineId, lineCode]) => ({ lineId, lineCode }))
    .sort((a, b) => (a.lineCode < b.lineCode ? -1 : a.lineCode > b.lineCode ? 1 : 0));
}

function resolveBestStation(
  query: string | null,
  provider: AssistantDataProvider,
  excludeStationId?: string | null,
): {
  readonly station: OfflineStationRecord;
  readonly matchSubtitle?: string;
  readonly matchedVia?: 'station' | 'alias' | 'landmark' | 'facility';
} | null {
  if (!query || query.trim().length === 0) {
    return null;
  }
  const matches = rankFuzzyStationSearch(
    query,
    {
      stations: provider.stations,
      aliases: provider.aliases,
      gates: provider.gates,
      facilities: provider.facilities,
    },
    { excludeStationId, limit: 1 },
  );
  if (matches.length === 0) return null;
  return {
    station: matches[0]!.station,
    matchSubtitle: matches[0]!.matchSubtitle,
    matchedVia: matches[0]!.matchedVia,
  };
}

function buildGroundingText(
  intent: AssistantResponse['intent'],
  summaryText: string,
  facts: readonly AssistantFactItem[],
): string {
  const lines = [`INTENT: ${intent}`, `VERIFIED_SUMMARY: ${summaryText}`];
  for (const fact of facts) {
    lines.push(`- ${fact.label}: ${fact.value}`);
  }
  return lines.join('\n');
}

function buildOfflineResponse(
  intent: AssistantResponse['intent'],
  summaryText: string,
  facts: readonly AssistantFactItem[],
  actions: readonly AssistantActionLink[],
): AssistantResponse {
  return {
    intent,
    summaryText,
    facts,
    actions,
    groundingSource: 'OFFLINE_SNAPSHOT',
    groundingFactsText: buildGroundingText(intent, summaryText, facts),
    usedGemini: false,
  };
}

function handleHelpIntent(): AssistantResponse {
  const summary =
    'Ask me anything about Delhi NCR Metro using your offline snapshot:\n' +
    '• Routes & fares: "How to reach Botanical Garden from Rajiv Chowk?"\n' +
    '• Avoid a disrupted line: "Rajiv Chowk to Kashmere Gate avoiding Yellow line"\n' +
    '• Exit gates: "Which gate at Rajiv Chowk for Palika Bazaar?"\n' +
    '• First/last trains: "First and last metro at Dwarka"\n' +
    '• Parking & washrooms: "Does Hudco/Hauz Khas have parking?"\n' +
    '• Nearest station: "Nearest metro station near me"';

  return buildOfflineResponse(
    'HELP',
    summary,
    [
      { label: 'Mode', value: 'Offline Snapshot Ready' },
      { label: 'Coverage', value: 'Routes, shortest-path fares, gates, timings & facilities' },
    ],
    [{ kind: 'OPEN_MAP', label: 'Open Network Map' }],
  );
}

function handleLiveStatusIntent(parsed: ParsedAssistantIntent): AssistantResponse {
  const lineHint =
    parsed.excludeLineIds.length > 0
      ? `Try: "Route from <Origin> to <Destination> avoiding <Line> line".`
      : 'If a corridor is closed or delayed, ask e.g. "Rajiv Chowk to Botanical Garden avoiding Blue line".';
  const summary =
    'Delhi Transit runs offline-first and does not have live train positions, crowd levels, or real-time delay feeds yet.\n\n' +
    `However, I can calculate an offline detour right now. ${lineHint}`;

  return buildOfflineResponse(
    'LIVE_STATUS_LIMITATION',
    summary,
    [
      { label: 'Live Telemetry', value: 'Not available (offline-first)' },
      { label: 'Detour Planning', value: 'Supported offline with line exclusion' },
    ],
    [{ kind: 'OPEN_MAP', label: 'Explore Network Lines' }],
  );
}

function handleRouteOrFareIntent(
  parsed: ParsedAssistantIntent,
  provider: AssistantDataProvider,
  availableLines: readonly AssistantAvailableLine[],
  options: AnswerAssistantQueryOptions,
): AssistantResponse {
  if (!parsed.originQuery || !parsed.destinationQuery) {
    return buildOfflineResponse(
      parsed.kind,
      'Please tell me both your origin and destination stations — for example: "From Rajiv Chowk to Hauz Khas" or "Fare from Noida Sector 18 to Kashmiri Gate on Sunday".',
      [],
      [],
    );
  }

  const originMatch = resolveBestStation(parsed.originQuery, provider);
  if (!originMatch) {
    return buildOfflineResponse(
      parsed.kind,
      `I could not find an origin station or landmark matching "${parsed.originQuery}" in your active offline snapshot.`,
      [],
      [],
    );
  }

  const destMatch = resolveBestStation(
    parsed.destinationQuery,
    provider,
    originMatch.station.stationId,
  );
  if (!destMatch) {
    return buildOfflineResponse(
      parsed.kind,
      `I found "${originMatch.station.stationName}", but could not find a destination matching "${parsed.destinationQuery}" in the active snapshot.`,
      [],
      [{ kind: 'OPEN_STATION', label: `Open ${originMatch.station.stationName}`, stationId: originMatch.station.stationId }],
    );
  }

  const origin = originMatch.station;
  const destination = destMatch.station;
  const travelDateIso = options.travelDateIso ?? todayIsoDate();
  const dayType: DayType =
    parsed.dayType !== 'WEEKDAY'
      ? parsed.dayType
      : options.defaultDayType ?? 'WEEKDAY';

  const lineNamesById = new Map<string, string>(
    availableLines.map((l) => [l.lineId, l.lineCode] as const),
  );

  try {
    const tokenEvaluated = evaluateSmartRoutes(provider.graph, provider.fareRules, {
      originStationId: origin.stationId,
      destinationStationId: destination.stationId,
      travelDateIso,
      dayType,
      paymentMethod: 'TOKEN',
      excludeLineIds:
        parsed.excludeLineIds.length > 0 ? parsed.excludeLineIds : undefined,
      maxAlternatives: 3,
    });
    const smartCardEvaluated = evaluateSmartRoutes(
      provider.graph,
      provider.fareRules,
      {
        originStationId: origin.stationId,
        destinationStationId: destination.stationId,
        travelDateIso,
        dayType,
        paymentMethod: 'SMART_CARD',
        excludeLineIds:
          parsed.excludeLineIds.length > 0 ? parsed.excludeLineIds : undefined,
        maxAlternatives: 3,
      },
    );

    const sortMode =
      parsed.preferredRouteMode === 'FASTEST' ? 'SMART' : parsed.preferredRouteMode;
    const sortedToken = sortEvaluatedRoutes(tokenEvaluated, sortMode);
    const best = sortedToken[0];

    if (!best) {
      return buildOfflineResponse(
        parsed.kind,
        `No routable path was found from ${origin.stationName} to ${destination.stationName} in the active snapshot.`,
        [],
        [],
      );
    }

    const matchingCard = smartCardEvaluated.find(
      (item) => item.corridorKey === best.corridorKey,
    );

    const route = best.route;
    const platforms = provider.platforms ?? [];
    const trackLegs = route.legs.filter((l) => l.legType === 'TRACK');
    const lineChain = trackLegs
      .map((leg) => {
        const lineName = formatMetroLineName(leg.lineCode, leg.lineId);
        const dir = resolveLegTerminalDirection(provider.graph, leg);
        const plat = resolveBoardingPlatform(
          platforms,
          leg.fromStationId,
          leg.lineId,
          dir,
        );
        return plat
          ? `${lineName} (${plat.platformLabel} · ${dir})`
          : `${lineName} (${dir})`;
      })
      .join(' → ');

    const interchangeParts: string[] = [];
    for (let i = 0; i < route.legs.length; i += 1) {
      const leg = route.legs[i]!;
      if (leg.legType === 'INTERCHANGE' || leg.legType === 'WALK') {
        const nextTrack = route.legs
          .slice(i + 1)
          .find((candidate) => candidate.legType === 'TRACK');
        const nextPlat = nextTrack
          ? resolveBoardingPlatform(
              platforms,
              nextTrack.fromStationId,
              nextTrack.lineId,
              resolveLegTerminalDirection(provider.graph, nextTrack),
            )
          : null;
        interchangeParts.push(
          nextPlat
            ? `${leg.fromStationName} (${nextPlat.platformLabel})`
            : leg.fromStationName,
        );
      }
    }

    const tokenFareLabel =
      best.fare.status === 'CALCULATED' && best.fare.totalFarePaise !== null
        ? formatPaiseForDisplay(best.fare.totalFarePaise)
        : best.fare.status === 'PARTIAL' && best.fare.totalFarePaise !== null
          ? `${formatPaiseForDisplay(best.fare.totalFarePaise)} + uncovered`
          : 'Unavailable';

    const cardFareLabel =
      matchingCard &&
      matchingCard.fare.status === 'CALCULATED' &&
      matchingCard.fare.totalFarePaise !== null
        ? formatPaiseForDisplay(matchingCard.fare.totalFarePaise)
        : null;

    const avoidedLabels = parsed.excludeLineIds
      .map((id) => lineNamesById.get(id) ?? id)
      .join(', ');

    const durationLabel = formatDurationMinutes(route.totalDurationSec);
    const transfersTotal = route.interchangeCount + route.walkingTransferCount;
    const transferText =
      transfersTotal === 0
        ? 'Direct (0 changes)'
        : `${transfersTotal} change${transfersTotal === 1 ? '' : 's'} at ${interchangeParts.join(', ')}`;

    const dayLabel = dayType === 'SUNDAY_HOLIDAY' ? 'Sun / Holiday' : 'Mon–Sat';

    const landmarkLeadLines: string[] = [];
    if (
      (originMatch.matchedVia === 'landmark' ||
        originMatch.matchedVia === 'facility') &&
      origin.stationName.toLowerCase() !== parsed.originQuery.toLowerCase()
    ) {
      landmarkLeadLines.push(
        `Nearest station to ${parsed.originQuery}: ${origin.stationName}`,
      );
    }
    if (
      (destMatch.matchedVia === 'landmark' ||
        destMatch.matchedVia === 'facility') &&
      destination.stationName.toLowerCase() !== parsed.destinationQuery.toLowerCase()
    ) {
      landmarkLeadLines.push(
        `Nearest station to ${parsed.destinationQuery}: ${destination.stationName}`,
      );
    }

    const summaryLines: string[] = [...landmarkLeadLines];
    if (parsed.kind === 'FARE_QUERY') {
      summaryLines.push(
        `Shortest-path fare from ${origin.stationName} to ${destination.stationName} (${dayLabel}):`,
      );
      summaryLines.push(
        cardFareLabel
          ? `• Token / QR: ${tokenFareLabel}  |  Smart Card: ${cardFareLabel}`
          : `• Fare: ${tokenFareLabel}`,
      );
      summaryLines.push(
        `Recommended route takes ~${durationLabel} (${route.totalStops} stops, ${transferText}). Fare stays the same whichever corridor you ride.`,
      );
    } else {
      summaryLines.push(
        `${origin.stationName} → ${destination.stationName}: ~${durationLabel} (${route.totalStops} stops, ${transferText}).`,
      );
      if (lineChain) {
        summaryLines.push(`Path: ${lineChain}`);
      }
      summaryLines.push(
        cardFareLabel
          ? `Fare (${dayLabel}): Token ${tokenFareLabel} · Smart Card ${cardFareLabel}.`
          : `Fare (${dayLabel}): ${tokenFareLabel}.`,
      );
      if (best.recommendationReason) {
        summaryLines.push(`Why this route: ${best.recommendationReason}.`);
      }
      if (sortedToken.length > 1) {
        const alt = sortedToken[1]!;
        summaryLines.push(
          `Alternative available: ${formatDurationMinutes(alt.route.totalDurationSec)} (${alt.route.interchangeCount + alt.route.walkingTransferCount} changes).`,
        );
      }
    }

    if (avoidedLabels) {
      summaryLines.push(`Excluded line(s): ${avoidedLabels}.`);
    }

    const facts: AssistantFactItem[] = [
      { label: 'From', value: origin.stationName },
      { label: 'To', value: destination.stationName },
      { label: 'Est. Time', value: `~${durationLabel} (${route.totalStops} stops)` },
      { label: 'Changes', value: transferText },
      {
        label: `Fare (${dayLabel})`,
        value: cardFareLabel
          ? `${tokenFareLabel} Token / ${cardFareLabel} Card`
          : tokenFareLabel,
      },
    ];
    if (lineChain) {
      facts.push({ label: 'Corridor', value: lineChain });
    }
    if (avoidedLabels) {
      facts.push({ label: 'Avoided', value: avoidedLabels });
    }

    const actions: AssistantActionLink[] = [
      {
        kind: 'OPEN_ROUTE',
        label: 'View Full Route',
        originStationId: origin.stationId,
        destinationStationId: destination.stationId,
        preference: parsed.preferredRouteMode,
        excludeLineIds:
          parsed.excludeLineIds.length > 0 ? parsed.excludeLineIds : undefined,
      },
      {
        kind: 'START_LIVE_JOURNEY',
        label: 'Start Live Journey',
        originStationId: origin.stationId,
        destinationStationId: destination.stationId,
        preference: parsed.preferredRouteMode,
        excludeLineIds:
          parsed.excludeLineIds.length > 0 ? parsed.excludeLineIds : undefined,
      },
    ];

    return buildOfflineResponse(parsed.kind, summaryLines.join('\n'), facts, actions);
  } catch (error: unknown) {
    if (error instanceof NoRouteFoundError || error instanceof RoutingError) {
      const avoidedMsg =
        parsed.excludeLineIds.length > 0
          ? ` while avoiding ${parsed.excludeLineIds.map((id) => lineNamesById.get(id) ?? id).join(', ')}`
          : '';
      return buildOfflineResponse(
        parsed.kind,
        `No routable metro path exists between ${origin.stationName} and ${destination.stationName}${avoidedMsg}: ${error.message}`,
        [
          { label: 'Origin', value: origin.stationName },
          { label: 'Destination', value: destination.stationName },
        ],
        [
          {
            kind: 'OPEN_ROUTE',
            label: 'Check in Route Planner',
            originStationId: origin.stationId,
            destinationStationId: destination.stationId,
            preference: 'FASTEST',
          },
        ],
      );
    }
    throw error;
  }
}

function handleExitGateIntent(
  parsed: ParsedAssistantIntent,
  provider: AssistantDataProvider,
): AssistantResponse {
  const stationMatch = resolveBestStation(parsed.stationQuery, provider);
  const landmarkTarget = parsed.landmarkQuery ?? parsed.stationQuery;

  // Case 1: Station identified -> rank that station's gates by landmark
  if (stationMatch) {
    const stationGates = provider.gates.filter(
      (g) => g.stationId === stationMatch.station.stationId,
    );
    if (stationGates.length > 0) {
      const targetQuery =
        landmarkTarget &&
        landmarkTarget.toLowerCase() !==
          stationMatch.station.stationName.toLowerCase()
          ? landmarkTarget
          : '';
      const recs = recommendExitGates(stationGates, {
        destinationQuery: targetQuery,
      });
      const top = recs[0];
      const recommended = recs.filter((r) => r.isRecommended);

      if (recommended.length > 0 && top) {
        const actions: AssistantActionLink[] = [
          {
            kind: 'OPEN_STATION',
            label: `Open ${stationMatch.station.stationName} Gates`,
            stationId: stationMatch.station.stationId,
            exitQuery: targetQuery || undefined,
          },
        ];
        if (top.gate.latitude !== null && top.gate.longitude !== null) {
          actions.push({
            kind: 'OPEN_URL',
            label: `Walk from ${top.gate.gateName}`,
            url: buildDirectionsUrl(
              targetQuery || {
                latitude: top.gate.latitude,
                longitude: top.gate.longitude,
              },
              'walking',
              targetQuery
                ? { latitude: top.gate.latitude, longitude: top.gate.longitude }
                : null,
            ),
          });
        }
        const formattedLandmark = top.gate.landmark
          ? formatGateLandmark(top.gate.landmark)
          : null;
        return buildOfflineResponse(
          'EXIT_GATE',
          `Best exit at ${stationMatch.station.stationName}: ${top.gate.gateName} — ${formattedLandmark ?? 'Landmark recorded'}.`,
          [
            { label: 'Station', value: stationMatch.station.stationName },
            { label: 'Recommended Exit', value: top.gate.gateName },
            {
              label: 'Nearby Landmark',
              value: formattedLandmark ?? 'Not specified',
            },
            {
              label: 'Accessibility',
              value:
                top.gate.isAccessible === true
                  ? 'Step-free / Accessible'
                  : 'Check station details',
            },
          ],
          actions,
        );
      }

      if (!targetQuery) {
        const gatePreview = stationGates
          .slice(0, 4)
          .map((g) => `${g.gateName}${g.landmark ? ` (${formatGateLandmark(g.landmark)})` : ''}`)
          .join('; ');
        return buildOfflineResponse(
          'EXIT_GATE',
          `${stationMatch.station.stationName} has ${stationGates.length} recorded gate(s): ${gatePreview}.`,
          [
            { label: 'Station', value: stationMatch.station.stationName },
            { label: 'Total Gates', value: String(stationGates.length) },
          ],
          [
            {
              kind: 'OPEN_STATION',
              label: `Browse ${stationMatch.station.stationName} Gates`,
              stationId: stationMatch.station.stationId,
            },
          ],
        );
      }
    }
  }

  // Case 2: Network-wide landmark -> gate lookup
  if (landmarkTarget) {
    const placeMatches = findGatesForPlace(
      landmarkTarget,
      provider.gates,
      provider.stations,
      3,
    );
    if (placeMatches.length > 0) {
      const top = placeMatches[0]!;
      const actions: AssistantActionLink[] = [
        {
          kind: 'OPEN_STATION',
          label: `Open ${top.station.stationName} (${top.gate.gateName})`,
          stationId: top.station.stationId,
          exitQuery: landmarkTarget,
        },
      ];
      if (top.gate.latitude !== null && top.gate.longitude !== null) {
        actions.push({
          kind: 'OPEN_URL',
          label: `Walk from ${top.gate.gateName}`,
          url: buildDirectionsUrl(landmarkTarget, 'walking', {
            latitude: top.gate.latitude,
            longitude: top.gate.longitude,
          }),
        });
      }

      const otherStations = placeMatches
        .slice(1)
        .map((m) => `${m.station.stationName} (${m.gate.gateName})`)
        .join(', ');
      const topLandmark = formatGateLandmark(top.matchedText);
      return buildOfflineResponse(
        'EXIT_GATE',
        `For "${landmarkTarget}", use ${top.station.stationName} — ${top.gate.gateName} (${topLandmark}).${
          otherStations ? ` Also nearby: ${otherStations}.` : ''
        }`,
        [
          { label: 'Nearest Station', value: top.station.stationName },
          { label: 'Recommended Gate', value: top.gate.gateName },
          { label: 'Landmark', value: topLandmark },
        ],
        actions,
      );
    }
  }

  return buildOfflineResponse(
    'EXIT_GATE',
    'I could not find a matching exit gate landmark in the active offline snapshot. Try naming the station and landmark, e.g. "Which gate at Rajiv Chowk for Palika Bazaar?".',
    [],
    stationMatch
      ? [
          {
            kind: 'OPEN_STATION',
            label: `Inspect ${stationMatch.station.stationName}`,
            stationId: stationMatch.station.stationId,
          },
        ]
      : [],
  );
}

function formatPlatformRowSummary(
  plat: StationPlatformRecord,
  lineNamesById: ReadonlyMap<string, string>,
): string {
  const lineName = formatMetroLineName(
    lineNamesById.get(plat.lineId) ?? plat.lineId,
    plat.lineId,
  );
  const noteSuffix = plat.notes ? ` (${plat.notes})` : '';
  return `• ${lineName} towards ${plat.directionHeadsign}: ${plat.platformLabel}${noteSuffix}`;
}

function handlePlatformIntent(
  parsed: ParsedAssistantIntent,
  provider: AssistantDataProvider,
  availableLines: readonly AssistantAvailableLine[],
): AssistantResponse {
  const stationMatch = resolveBestStation(parsed.stationQuery, provider);
  if (!stationMatch) {
    return buildOfflineResponse(
      'PLATFORM_QUERY',
      'Which station do you want platform details for? Example: "Which platform at Rajiv Chowk for Noida?".',
      [],
      [],
    );
  }

  const station = stationMatch.station;
  const platforms = provider.platforms ?? [];
  const lineNamesById = new Map<string, string>(
    availableLines.map((l) => [l.lineId, l.lineCode] as const),
  );

  const stationPlatforms = platforms.filter(
    (p) =>
      p.stationId === station.stationId &&
      (!parsed.lineQuery || p.lineId === parsed.lineQuery),
  );

  if (stationPlatforms.length === 0) {
    return buildOfflineResponse(
      'PLATFORM_QUERY',
      `Platform number not yet verified for ${station.stationName} in your active snapshot.`,
      [{ label: 'Station', value: station.stationName }],
      [
        {
          kind: 'OPEN_STATION',
          label: `Open ${station.stationName}`,
          stationId: station.stationId,
        },
      ],
    );
  }

  if (parsed.destinationQuery) {
    let matched = resolvePlatformsForDirectionQuery(
      stationPlatforms,
      station.stationId,
      parsed.destinationQuery,
      parsed.lineQuery,
    );

    // If direction words did not match a terminus headsign directly, try resolving destination station
    // and routing the first Metro leg to get exact boarding direction + platform.
    if (matched.length === 0) {
      const destMatch = resolveBestStation(
        parsed.destinationQuery,
        provider,
        station.stationId,
      );
      if (destMatch) {
        try {
          const evaluated = evaluateSmartRoutes(provider.graph, provider.fareRules, {
            originStationId: station.stationId,
            destinationStationId: destMatch.station.stationId,
            travelDateIso: todayIsoDate(),
            dayType: 'WEEKDAY',
            paymentMethod: 'TOKEN',
            maxAlternatives: 1,
          });
          const firstTrack = evaluated[0]?.route.legs.find(
            (l) => l.legType === 'TRACK',
          );
          if (firstTrack) {
            const dir = resolveLegTerminalDirection(provider.graph, firstTrack);
            const resolved = resolveBoardingPlatform(
              stationPlatforms,
              station.stationId,
              firstTrack.lineId,
              dir,
            );
            if (resolved) {
              matched = [resolved];
            }
          }
        } catch {
          // Fall through cleanly if no route is found
        }
      }
    }

    if (matched.length === 0) {
      return buildOfflineResponse(
        'PLATFORM_QUERY',
        `Platform number not yet verified for "${parsed.destinationQuery}" at ${station.stationName}.`,
        [{ label: 'Station', value: station.stationName }],
        [
          {
            kind: 'OPEN_STATION',
            label: `Open ${station.stationName} Timings`,
            stationId: station.stationId,
          },
        ],
      );
    }

    const linesText = matched
      .map((p) => formatPlatformRowSummary(p, lineNamesById))
      .join('\n');
    const primary = matched[0]!;
    return buildOfflineResponse(
      'PLATFORM_QUERY',
      `Boarding platform at ${station.stationName}:\n${linesText}`,
      [
        { label: 'Station', value: station.stationName },
        { label: 'Platform', value: primary.platformLabel },
        { label: 'Direction', value: `Towards ${primary.directionHeadsign}` },
      ],
      [
        {
          kind: 'OPEN_STATION',
          label: `Open ${station.stationName}`,
          stationId: station.stationId,
        },
      ],
    );
  }

  const linesText = stationPlatforms
    .slice(0, 6)
    .map((p) => formatPlatformRowSummary(p, lineNamesById))
    .join('\n');
  return buildOfflineResponse(
    'PLATFORM_QUERY',
    `Verified platforms at ${station.stationName}:\n${linesText}`,
    [
      { label: 'Station', value: station.stationName },
      { label: 'Platform', value: stationPlatforms.map((p) => p.platformCode).join(' / ') },
    ],
    [
      {
        kind: 'OPEN_STATION',
        label: `Open ${station.stationName}`,
        stationId: station.stationId,
      },
    ],
  );
}

async function handleTimingsIntent(
  parsed: ParsedAssistantIntent,
  provider: AssistantDataProvider,
  options: AnswerAssistantQueryOptions,
): Promise<AssistantResponse> {
  const stationMatch = resolveBestStation(parsed.stationQuery, provider);
  if (!stationMatch) {
    return buildOfflineResponse(
      'TIMINGS',
      'Which station do you want first & last metro timings for? Example: "First and last metro at Rajiv Chowk".',
      [],
      [],
    );
  }

  const station = stationMatch.station;
  const allTimings = await provider.getStationTimings(station.stationId);
  if (allTimings.length === 0) {
    return buildOfflineResponse(
      'TIMINGS',
      `No first/last metro schedule records are stored for ${station.stationName} in your active snapshot.`,
      [{ label: 'Station', value: station.stationName }],
      [
        {
          kind: 'OPEN_STATION',
          label: `Open ${station.stationName}`,
          stationId: station.stationId,
        },
      ],
    );
  }

  const targetDay: TimingDayType =
    parsed.timingDayType !== 'WEEKDAY' || /\bweekday\b/i.test(parsed.rawQuery)
      ? parsed.timingDayType
      : options.defaultTimingDayType ?? 'WEEKDAY';

  const matching = allTimings.filter(
    (t) => t.dayType === targetDay || t.dayType === 'ALL',
  );
  const rows = matching.length > 0 ? matching : allTimings;

  const facts: AssistantFactItem[] = rows.slice(0, 5).map((t) => ({
    label: `${t.lineCode} (${t.directionHeadsign})`,
    value: `First ${t.firstTrainTime ?? '—'} · Last ${t.lastTrainTime ?? '—'}`,
  }));

  const summary =
    `${station.stationName} metro timings (${targetDay}):\n` +
    rows
      .slice(0, 4)
      .map(
        (t) =>
          `• ${t.lineCode} → ${t.directionHeadsign}: First ${t.firstTrainTime ?? 'N/A'}, Last ${t.lastTrainTime ?? 'N/A'}`,
      )
      .join('\n');

  return buildOfflineResponse('TIMINGS', summary, facts, [
    {
      kind: 'OPEN_STATION',
      label: `All ${station.stationName} Timings`,
      stationId: station.stationId,
    },
  ]);
}

function formatAmenityAccessLabel(access: string): string | null {
  if (access === 'paid') return 'Paid area';
  if (access === 'unpaid') return 'Unpaid area';
  if (access === 'both') return 'Paid & unpaid areas';
  return null;
}

function handleFacilitiesIntent(
  parsed: ParsedAssistantIntent,
  provider: AssistantDataProvider,
): AssistantResponse {
  const lowerQuery = parsed.rawQuery.toLowerCase();
  const isFoodQuery =
    /\b(food\s*courts?|food|snacks?|cafes?|eat|eating|retail|mall)\b/.test(
      lowerQuery,
    );
  const isNetworkListQuery = /\b(which\s+stations?|list\s+stations?|stations?\s+(?:with|have|having))\b/.test(
    lowerQuery,
  );
  const stationMatch = isNetworkListQuery
    ? null
    : resolveBestStation(parsed.stationQuery, provider);

  const allAmenities = provider.amenities ?? [];
  if (isFoodQuery && (!stationMatch || isNetworkListQuery)) {
    const foodCourtMode = /\bfood\s*courts?\b/.test(lowerQuery) || !/\bsnacks?|cafes?\b/.test(lowerQuery);
    const matchedAmenities = allAmenities
      .filter((a) =>
        foodCourtMode
          ? a.hasFoodCourt === true
          : a.hasFoodCourt === true || a.hasSnackShops === true,
      )
      .map((a) => {
        const stationName =
          provider.graph.stations.get(a.stationId)?.stationName ??
          provider.stations.find((s) => s.stationId === a.stationId)
            ?.stationName ??
          a.stationId;
        return { record: a, stationName };
      })
      .sort((a, b) => {
        const hubA = a.record.retailHubName ? 0 : 1;
        const hubB = b.record.retailHubName ? 0 : 1;
        if (hubA !== hubB) return hubA - hubB;
        return a.stationName.localeCompare(b.stationName);
      });

    if (matchedAmenities.length === 0) {
      return buildOfflineResponse(
        'FACILITIES',
        'No stations with verified food court records are available in the active offline snapshot.',
        [],
        [],
      );
    }

    const preview = matchedAmenities.slice(0, 6);
    const lines = preview.map((item) => {
      const hubPart = item.record.retailHubName
        ? ` (${item.record.retailHubName})`
        : '';
      const accessPart = formatAmenityAccessLabel(item.record.areaAccess);
      return `• ${item.stationName}${hubPart}${accessPart ? ` · ${accessPart}` : ''}`;
    });
    const moreNote =
      matchedAmenities.length > preview.length
        ? `\n(${matchedAmenities.length} stations total in snapshot via OpenStreetMap contributors.)`
        : '';

    return buildOfflineResponse(
      'FACILITIES',
      `Stations with ${foodCourtMode ? 'food courts' : 'food or snack options'}:\n${lines.join('\n')}${moreNote}`,
      [
        {
          label: 'Stations Listed',
          value: String(matchedAmenities.length),
        },
        ...preview.slice(0, 3).map((item) => ({
          label: item.stationName,
          value: item.record.retailHubName ?? 'Food court available',
        })),
      ],
      preview.slice(0, 3).map((item) => ({
        kind: 'OPEN_STATION' as const,
        label: `Open ${item.stationName}`,
        stationId: item.record.stationId,
      })),
    );
  }

  if (!stationMatch) {
    return buildOfflineResponse(
      'FACILITIES',
      'Which station do you want food court, parking, or washroom details for? Example: "Does Nehru Place have food courts?" or "Which stations have a food court?".',
      [],
      [],
    );
  }

  const station = stationMatch.station;
  const record =
    provider.facilities.find((f) => f.stationId === station.stationId) ?? null;
  const parsedFac = parseStructuredFacilities(record);
  const amenity =
    allAmenities.find((a) => a.stationId === station.stationId) ?? null;

  if (
    isFoodQuery &&
    (!amenity ||
      (!amenity.retailHubName &&
        amenity.hasFoodCourt !== true &&
        amenity.hasSnackShops !== true))
  ) {
    return buildOfflineResponse(
      'FACILITIES',
      `Food court and snack shop details are not yet verified for ${station.stationName} in this offline snapshot.`,
      [{ label: 'Station', value: station.stationName }],
      [
        {
          kind: 'OPEN_STATION',
          label: `Open ${station.stationName}`,
          stationId: station.stationId,
        },
      ],
    );
  }

  const facts: AssistantFactItem[] = [
    { label: 'Station', value: station.stationName },
  ];
  if (amenity?.retailHubName) {
    facts.push({ label: 'Retail Hub', value: amenity.retailHubName });
  }
  if (amenity?.hasFoodCourt === true) {
    const accessLabel = formatAmenityAccessLabel(amenity.areaAccess);
    facts.push({
      label: 'Food Court',
      value: accessLabel ? `Available (${accessLabel})` : 'Available',
    });
  }
  if (amenity?.hasSnackShops === true) {
    facts.push({ label: 'Snack Shops', value: 'Available' });
  }
  if (parsedFac.structureType) {
    facts.push({ label: 'Type', value: parsedFac.structureType });
  }
  if (parsedFac.hasWashroom === true || amenity?.hasWashroom === true) {
    facts.push({
      label: 'Washrooms',
      value: parsedFac.washroomLabel ?? 'Available',
    });
  } else if (parsedFac.hasWashroom === false) {
    facts.push({
      label: 'Washrooms',
      value: parsedFac.washroomLabel ?? 'Not listed',
    });
  }
  if (amenity?.hasAtm === true) {
    facts.push({ label: 'ATM', value: 'Available' });
  }
  if (amenity?.hasLift === true) {
    facts.push({ label: 'Lift / Elevator', value: 'Available' });
  }

  const parkingLabel =
    parsedFac.hasParking === true
      ? 'Available'
      : 'Not available';
  facts.push({ label: 'Parking', value: parkingLabel });

  const parkingEntrance = parsedFac.parkingGateLocation
    ? formatGateLandmark(parsedFac.parkingGateLocation)
    : null;
  if (parkingEntrance) {
    facts.push({ label: 'Parking Entrance', value: parkingEntrance });
  }

  const detailBits: string[] = [];
  if (amenity?.retailHubName) {
    detailBits.push(amenity.retailHubName);
  }
  if (amenity?.hasFoodCourt === true) {
    const accessLabel = formatAmenityAccessLabel(amenity.areaAccess);
    detailBits.push(
      accessLabel ? `Food court (${accessLabel})` : 'Food court available',
    );
  } else if (amenity?.hasSnackShops === true) {
    detailBits.push('Snack shops / cafes nearby');
  }
  if (amenity?.hasAtm === true) {
    detailBits.push('ATM available');
  }
  if (amenity?.hasLift === true) {
    detailBits.push('Lift available');
  }
  if (parsedFac.hasWashroom === true || amenity?.hasWashroom === true) {
    detailBits.push('Washrooms available');
  }
  if (record !== null || parsedFac.hasParking === true) {
    detailBits.push(
      `Parking ${parkingLabel.toLowerCase()}${parkingEntrance ? ` (${parkingEntrance})` : ''}`,
    );
  }
  if (parsedFac.structureType) {
    detailBits.push(parsedFac.structureType);
  }

  const summary =
    record === null && amenity === null
      ? `No detailed facility or amenity data is recorded for ${station.stationName} in the active snapshot.`
      : `${station.stationName}: ${detailBits.join(' · ')}.`;

  return buildOfflineResponse('FACILITIES', summary, facts, [
    {
      kind: 'OPEN_STATION',
      label: `Open ${station.stationName} Facilities`,
      stationId: station.stationId,
    },
  ]);
}

function handleLineInfoIntent(
  parsed: ParsedAssistantIntent,
  provider: AssistantDataProvider,
): AssistantResponse {
  const directory = buildNetworkLineDirectory(provider.stations, [
    ...provider.graph.nodes.values(),
  ]);

  if (parsed.lineQuery) {
    const line = directory.find((l) => l.lineId === parsed.lineQuery);
    if (line && line.stations.length > 0) {
      const start = line.stations[0]!.stationName;
      const end = line.stations[line.stations.length - 1]!.stationName;
      const interchanges = line.stations
        .filter((s) => s.isInterchange)
        .slice(0, 6)
        .map((s) => s.stationName)
        .join(', ');
      return buildOfflineResponse(
        'LINE_INFO',
        `${line.lineCode} Line (${line.operatorId}) connects ${start} to ${end} with ${line.stationCount} stations and ${line.interchangeCount} interchanges.${
          interchanges ? ` Key interchanges: ${interchanges}.` : ''
        }`,
        [
          { label: 'Corridor', value: `${start} ↔ ${end}` },
          { label: 'Stations', value: String(line.stationCount) },
          { label: 'Interchanges', value: String(line.interchangeCount) },
        ],
        [{ kind: 'OPEN_MAP', label: 'View on Network Map' }],
      );
    }
  }

  const stationMatch = resolveBestStation(parsed.stationQuery, provider);
  if (stationMatch) {
    const nodeIds = provider.graph.stationNodes.get(stationMatch.station.stationId) ?? [];
    const lines = [
      ...new Set(
        nodeIds
          .map((nid) => provider.graph.nodes.get(nid)?.lineCode)
          .filter((code): code is string => Boolean(code)),
      ),
    ];
    return buildOfflineResponse(
      'LINE_INFO',
      `${stationMatch.station.stationName} is served by ${
        lines.length > 0 ? lines.join(', ') : 'recorded transit corridor(s)'
      }.`,
      [
        { label: 'Station', value: stationMatch.station.stationName },
        { label: 'Lines', value: lines.join(', ') || 'Unknown' },
        {
          label: 'Interchange',
          value: lines.length > 1 ? 'Yes (multi-line hub)' : 'Single-line station',
        },
      ],
      [
        {
          kind: 'OPEN_STATION',
          label: `Open ${stationMatch.station.stationName}`,
          stationId: stationMatch.station.stationId,
        },
      ],
    );
  }

  return buildOfflineResponse(
    'LINE_INFO',
    `Your active snapshot contains ${directory.length} metro line(s). Ask about a specific line (e.g. "Blue line") or station (e.g. "Which lines serve Kashmere Gate?").`,
    [{ label: 'Lines Loaded', value: String(directory.length) }],
    [{ kind: 'OPEN_MAP', label: 'Open Network Explorer' }],
  );
}

function handleNearbyIntent(
  provider: AssistantDataProvider,
  userCoords: GeoCoordinates | null | undefined,
): AssistantResponse {
  if (!userCoords) {
    return buildOfflineResponse(
      'NEARBY_STATIONS',
      'Location permission or GPS coordinates are not available right now. Enable location access to find nearest metro stations offline.',
      [{ label: 'Location', value: 'Unavailable / Not granted' }],
      [{ kind: 'OPEN_MAP', label: 'Browse Stations on Map' }],
    );
  }

  const nearby = findNearbyStations(
    userCoords,
    provider.stations,
    [...provider.graph.nodes.values()],
    { limit: 3 },
  );

  if (nearby.length === 0) {
    return buildOfflineResponse(
      'NEARBY_STATIONS',
      'No stations with GPS coordinates were found near your current location in the active snapshot.',
      [],
      [],
    );
  }

  const closest = nearby[0]!;
  const facts: AssistantFactItem[] = nearby.map((item, idx) => ({
    label: idx === 0 ? 'Closest' : `#${idx + 1} Nearest`,
    value: `${item.station.stationName} (${item.formattedDistance} straight-line)`,
  }));

  const actions: AssistantActionLink[] = [
    {
      kind: 'OPEN_STATION',
      label: `Open ${closest.station.stationName}`,
      stationId: closest.station.stationId,
    },
  ];
  if (closest.station.latitude !== null && closest.station.longitude !== null) {
    actions.push({
      kind: 'OPEN_URL',
      label: `Walk to ${closest.station.stationName}`,
      url: buildDirectionsUrl(
        { latitude: closest.station.latitude, longitude: closest.station.longitude },
        'walking',
        userCoords,
      ),
    });
  }

  return buildOfflineResponse(
    'NEARBY_STATIONS',
    `Nearest metro stations (straight-line distance):\n` +
      nearby
        .map(
          (item, i) =>
            `${i + 1}. ${item.station.stationName} — ${item.formattedDistance}`,
        )
        .join('\n'),
    facts,
    actions,
  );
}

/**
 * Answers any commuter question deterministically from the offline snapshot.
 */
export async function answerAssistantQuery(
  query: string,
  provider: AssistantDataProvider,
  options: AnswerAssistantQueryOptions = {},
): Promise<AssistantResponse> {
  const trimmed = query.trim();
  if (!trimmed) {
    return handleHelpIntent();
  }

  const availableLines = buildAvailableLines(provider);
  const parsed = parseAssistantIntent(trimmed, availableLines);

  switch (parsed.kind) {
    case 'LIVE_STATUS_LIMITATION':
      return handleLiveStatusIntent(parsed);
    case 'ROUTE_PLAN':
    case 'FARE_QUERY':
      return handleRouteOrFareIntent(parsed, provider, availableLines, options);
    case 'EXIT_GATE':
      return handleExitGateIntent(parsed, provider);
    case 'PLATFORM_QUERY':
      return handlePlatformIntent(parsed, provider, availableLines);
    case 'TIMINGS':
      return handleTimingsIntent(parsed, provider, options);
    case 'FACILITIES':
      return handleFacilitiesIntent(parsed, provider);
    case 'LINE_INFO':
      return handleLineInfoIntent(parsed, provider);
    case 'NEARBY_STATIONS':
      return handleNearbyIntent(provider, options.userCoords);
    case 'HELP':
    default:
      return handleHelpIntent();
  }
}
