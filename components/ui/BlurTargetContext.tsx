import { createContext, useContext, type ComponentRef, type RefObject } from 'react';
import type { View } from 'react-native';

export type BlurTargetRef = RefObject<ComponentRef<typeof View> | null>;

const BlurTargetContext = createContext<BlurTargetRef | null>(null);

export const BlurTargetProvider = BlurTargetContext.Provider;

export function useBlurTarget(): BlurTargetRef | null {
  return useContext(BlurTargetContext);
}
