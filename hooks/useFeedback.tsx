import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { FeedbackSheet } from '@/components/FeedbackSheet';
import type { BlurTargetRef } from '@/components/ui/BlurTargetContext';
import {
  flushAppPendingFeedback,
  refreshPendingFeedbackCount,
  subscribeToPendingFeedbackCount,
} from '@/services/feedback/feedbackRuntime';
import type {
  FeedbackCategory,
  FeedbackFlushResult,
} from '@/services/feedback/feedbackService';

export interface OpenFeedbackOptions {
  readonly defaultCategory?: FeedbackCategory;
  readonly contextLabel?: string;
}

interface FeedbackContextValue {
  readonly openFeedback: (options?: OpenFeedbackOptions) => void;
  readonly closeFeedback: () => void;
  readonly pendingCount: number;
  readonly retryPendingFeedback: () => Promise<FeedbackFlushResult>;
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export interface FeedbackProviderProps {
  readonly children: ReactNode;
  readonly blurTarget: BlurTargetRef | null;
}

export function FeedbackProvider({
  children,
  blurTarget,
}: FeedbackProviderProps) {
  const [visible, setVisible] = useState(false);
  const [defaultCategory, setDefaultCategory] =
    useState<FeedbackCategory>('App Bug');
  const [contextLabel, setContextLabel] = useState<string | undefined>(
    undefined,
  );
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    const unsub = subscribeToPendingFeedbackCount(setPendingCount);
    refreshPendingFeedbackCount().catch(() => undefined);
    flushAppPendingFeedback().catch(() => undefined);

    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        flushAppPendingFeedback().catch(() => undefined);
      }
    });

    return () => {
      unsub();
      appSub.remove();
    };
  }, []);

  const openFeedback = useCallback((options?: OpenFeedbackOptions) => {
    setDefaultCategory(options?.defaultCategory ?? 'App Bug');
    setContextLabel(options?.contextLabel);
    setVisible(true);
  }, []);

  const closeFeedback = useCallback(() => {
    setVisible(false);
  }, []);

  const retryPendingFeedback = useCallback(async () => {
    return flushAppPendingFeedback();
  }, []);

  const value = useMemo<FeedbackContextValue>(
    () => ({
      openFeedback,
      closeFeedback,
      pendingCount,
      retryPendingFeedback,
    }),
    [closeFeedback, openFeedback, pendingCount, retryPendingFeedback],
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <FeedbackSheet
        visible={visible}
        defaultCategory={defaultCategory}
        contextLabel={contextLabel}
        blurTarget={blurTarget}
        onClose={closeFeedback}
      />
    </FeedbackContext.Provider>
  );
}

export function useFeedback(): FeedbackContextValue {
  const ctx = useContext(FeedbackContext);
  if (!ctx) {
    throw new Error('useFeedback must be used within a FeedbackProvider.');
  }
  return ctx;
}
