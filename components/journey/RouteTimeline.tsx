import { StyleSheet, View } from 'react-native';

import { InterchangeIndicator } from '@/components/journey/InterchangeIndicator';
import { MetroLineSegment } from '@/components/journey/MetroLineSegment';
import type { RouteTimelineStep } from '@/types/transit';

export interface RouteTimelineProps {
  steps: readonly RouteTimelineStep[];
}

export function RouteTimeline({ steps }: RouteTimelineProps) {
  let lastLineIndex = -1;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    if (steps[i]?.type === 'line') {
      lastLineIndex = i;
      break;
    }
  }

  return (
    <View style={styles.container} accessibilityLabel="Transit line breakdown">
      {steps.map((step, index) => {
        if (step.type === 'interchange') {
          return <InterchangeIndicator key={step.id} interchange={step} />;
        }

        return (
          <MetroLineSegment
            key={step.id}
            segment={step}
            isFinalSegment={index === lastLineIndex}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
  },
});
